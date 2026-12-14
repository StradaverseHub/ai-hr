/** Canonical confirmation-date precedence used by the employment status owner. */
export type EmploymentConfirmationDates = {
  finalConfirmationDate?: string | null; confirmationDate?: string | null;
  probationEndDate?: string | null; provisionalEndOn?: string | null;
};
/**
 * The R81 four-step fallback: a recorded confirmation, else the probation end date, else the date written at hire.
 * Still the owner for letters ("probation due"), the probation review population and the V9 matching class. It is NOT
 * the Employee Status rule any more — see `employmentStatusConfirmationDate`.
 */
export function employmentConfirmationDate(source: EmploymentConfirmationDates): string | null {
  return source.finalConfirmationDate ?? source.confirmationDate ?? source.probationEndDate ?? source.provisionalEndOn ?? null;
}
/**
 * 7595a9c5 — the date Employee Status reads: the RECORDED confirmation only (the extended date when HR extended the
 * probation, else the confirmation date). Blank means the employee has not been confirmed and stays on Probation; the
 * probation end and hire-time dates no longer stand in for it. SQL twin: app.employment_status_confirmation_date (8710).
 */
export function employmentStatusConfirmationDate(source: Pick<EmploymentConfirmationDates, 'finalConfirmationDate' | 'confirmationDate'>): string | null {
  return source.finalConfirmationDate ?? source.confirmationDate ?? null;
}
