/** Client-safe Payroll display surface. The formatter has type-only schema dependencies;
 * never import the database-backed service facade into a browser component. */
export {formatPayRule} from '../../core/pay-rule';
/** db45b286 — which pay items the two ORP totals count. Pure, like the formatter: the screens list what payroll adds. */
export {ORP_TOTAL_REFS,payRuleOrpTotals,planOrpTotals} from '../../core/pay-rule';
export type {OrpTotal,OrpTotalRef,PayRule} from '../../core/pay-rule';
