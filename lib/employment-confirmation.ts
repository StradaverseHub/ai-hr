/** Canonical confirmation-date precedence used by the employment status owner. */
export type EmploymentConfirmationDates = {
  finalConfirmationDate?: string | null; confirmationDate?: string | null;
  probationEndDate?: string | null; provisionalEndOn?: string | null;
};
/**
 * The R81 four-step fallback: a recorded confirmation, else the probation end date, else the date written at hire.
 * Still the owner for letters ("probation due"), the probation review population and the V9 matching class, and the
 * Employee Status rule for employments that joined before the cut-over — see `statusOnProbation`.
 */
export function employmentConfirmationDate(source: EmploymentConfirmationDates): string | null {
  return source.finalConfirmationDate ?? source.confirmationDate ?? source.probationEndDate ?? source.provisionalEndOn ?? null;
}
/**
 * 7595a9c5 — the date Employee Status reads: the RECORDED confirmation only (the extended date when HR extended the
 * probation, else the confirmation date). Blank means the employee has not been confirmed and stays on Probation; the
 * probation end and hire-time dates no longer stand in for it. Only for employments that joined on or after the cut-over
 * below. SQL twin: app.employment_status_confirmation_date (8920).
 */
export function employmentStatusConfirmationDate(source: Pick<EmploymentConfirmationDates, 'finalConfirmationDate' | 'confirmationDate'>): string | null {
  return source.finalConfirmationDate ?? source.confirmationDate ?? null;
}
/**
 * 7595a9c5 cut-over (owner, 14 December 2026: "Should not change old data", "Use 1 Jan 2027"): the blank-means-Probation
 * rule above applies only to an employment whose Group Join Date (`hiredOn`) is on or after this day. Earlier joiners keep
 * R81's ladder, so their status and past reports read as before 7595a9c5. `hiredOn`, not `joinDate`: it is fixed for the
 * employment, while `joinDate` moves on an internal company transfer.
 */
export const STATUS_CONFIRMATION_CUTOVER = '2027-01-01';
/**
 * Rule 5 of the Employee Status ladder, alone: is the employment within its probation on `day`? Joined before the
 * cut-over (or join date unknown): R81 — on probation only before a known confirmation/probation-end date. Joined on or
 * after: the recorded Confirmation Date only — blank, or still in the future, is Probation. SQL twin:
 * app.employment_status_probation_on (9040).
 */
export function statusOnProbation(source: EmploymentConfirmationDates & { hiredOn: string | null | undefined }, day: string): boolean {
  if (!source.hiredOn || source.hiredOn < STATUS_CONFIRMATION_CUTOVER) {
    const confirmation = employmentConfirmationDate(source);
    return confirmation != null && day < confirmation;
  }
  const confirmation = employmentStatusConfirmationDate(source);
  return confirmation == null || day < confirmation;
}
