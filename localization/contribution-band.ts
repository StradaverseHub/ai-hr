/**
 * Board db78f269 — WHERE A CONTRIBUTION TABLE STARTS, for the calculation and for the screens.
 *
 * A band stores only its upper limit, so "From" is derived. The payroll calculation, the table editor and the
 * Statutory Configuration pages all derive it HERE, so the From a person reads and the wage payroll charges from
 * cannot differ. Dependency-free: the editor is a client component and must not import a country pack.
 */

/** The wage the first row of every EPF, SOCSO, SKBBK and EIS table starts at. RM0.00 is below it. */
export const FIRST_BAND_FROM = 0.01;

/** Where a row starts: one sen above the row before it, or RM0.01 for the first row (no row before it). */
export function bandFrom(previousUpTo?: number | null): number {
  return previousUpTo == null ? FIRST_BAND_FROM : Math.round((previousUpTo + 0.01) * 100) / 100;
}

/** True when there are no wages to charge on: RM0.00 (or below) matches no row, so nothing is contributed. */
export function belowFirstBand(wage: number): boolean {
  return wage <= 0;
}
