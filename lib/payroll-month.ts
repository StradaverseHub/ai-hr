/**
 * 2c3ed4c6 — A PAYROLL MONTH IS ONE RECORD PER COMPANY, PERIOD AND PAYROLL CYCLE, whatever the source.
 *
 * The AIHR run of a month and the Payroll History imports it treats as already paid belong to one month record: an
 * import counts against the run that would otherwise pay its employees — the month's REGULAR run for an import of a
 * regular cycle (the regular run pays every regular cycle of the company, core/payroll.ts collectableCycleIds), or the
 * run of the same cycle for any other cycle. It is the rule the run itself uses to leave those employees out
 * (core/payroll-employment-eligibility.ts payrollImportedHistoryCoversPeriod), so the Payroll Process row, the month
 * view and the run agree about whose month is whose. Shared by app/payroll/dashboard-logic.ts and
 * core/payroll-view.ts (payrollMonthView). No money here.
 */
export type PayrollMonthKeyRun = { companyId: string; payPeriod: string; runType: string; payrollCycleId?: string | null };
/** The key an AIHR run is found by for the imports it covers (`runType` = the run's type), and the key an import looks
 * for (`runType` = its cycle's run type). Null: a non-regular run with no cycle of its own covers no import. */
export function payrollMonthKey(r: PayrollMonthKeyRun): string | null {
  return r.runType === 'regular' ? `${r.companyId}|${r.payPeriod}|regular` : r.payrollCycleId ? `${r.companyId}|${r.payPeriod}|cycle:${r.payrollCycleId}` : null;
}
/** 02e2e6f6 — the identity of a combined import-only row: company, period, the configured cycle, and the cycle name the
 * history was imported under (case and spacing ignored), so two differently named cycles never merge. */
export function payrollImportGroupKey(row: {
  companyId: string;
  payPeriod: string;
  payrollCycleId?: string | null;
  historyImportCycleName?: string | null;
}): string {
  return [row.companyId, row.payPeriod, row.payrollCycleId ?? '', (row.historyImportCycleName ?? '').trim().toLowerCase()].join('|');
}
/** Where an employee's month came from, on the month view. */
export type PayrollMonthSource = 'system' | 'import';
/** An employee's state on the month view: the AIHR run's (processed, reprocess required, closed), imported, or not yet
 * processed (in the AIHR run's population with no result in the month). */
export const PAYROLL_MONTH_STATUSES = ['processed', 'reprocess_required', 'closed', 'imported', 'not_processed'] as const;
export type PayrollMonthStatus = (typeof PAYROLL_MONTH_STATUSES)[number];
export const PAYROLL_MONTH_SOURCES = ['system', 'import'] as const;
