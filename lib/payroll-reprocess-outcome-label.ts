/**
 * c44996cc — the label of one recorded reprocess outcome, as a key under `payroll.batch`. Pure: every screen that names an
 * employee's processing status (the Reprocess results, the run's payslip list, Individual Payslip, its PDF, the payroll
 * processing history and the audit log) reads it from here, so they cannot disagree.
 *
 * The stored outcome is unchanged: an employee who resigned before the month is `excluded` (payslip removed) or
 * `not_eligible` (payslip kept until it can be removed) with reason RESIGNED_BEFORE_PERIOD. Those two read as
 * "No payroll – Resigned" and "No payroll – Resigned: removal needs approval"; every other outcome keeps its label.
 */
export type ReprocessOutcomeLabelInput = { status: string; reasonCode?: string | null };

export const isNoPayrollResigned = (o: ReprocessOutcomeLabelInput) =>
  o.status === 'excluded' && o.reasonCode === 'RESIGNED_BEFORE_PERIOD';

export const isNoPayrollResignedPending = (o: ReprocessOutcomeLabelInput) =>
  o.status === 'not_eligible' && o.reasonCode === 'RESIGNED_BEFORE_PERIOD';

export function reprocessOutcomeStatusKey(o: ReprocessOutcomeLabelInput): string {
  if (isNoPayrollResigned(o)) return 'reprocessOutcomeNoPayrollResigned';
  if (isNoPayrollResignedPending(o)) return 'reprocessOutcomeNoPayrollResignedPending';
  return `reprocessOutcomeStatus.${o.status}`;
}
