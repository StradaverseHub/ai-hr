/**
 * Board 29246f3d stage 2 · THE Replacement Credit expiry arithmetic, in one pure module that the server
 * (core/toil.ts, which re-exports every function here) and HR's Add Replacement Credit form both read, so
 * the warning the form shows and the date the grant freezes cannot drift apart. No database, no zone: every
 * caller has already reduced its instants to Kuala Lumpur YYYY-MM-DD strings through lib/hr-date.
 */
import type { ToilExpiryBasis, ToilExpiryUnit } from '@/db/schema';

const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * 296fc027 · CALENDAR-month addition, with the short-month clamp stated rather than inherited.
 *
 * An employee told "3 months" expects the same day-of-month three months on, so this is NOT `addDays(date,
 * n * 30)` — over a year that drifts by five days, always in the employer's favour.
 *
 * THE CLAMP IS THE PART WORTH READING. 31 January + 1 month has no correct answer; every convention picks
 * one. JavaScript's own `Date` picks the WRONG one for an expiry date: `setUTCMonth(1)` on 31 Jan rolls
 * FORWARD into 2/3 March, so an expiry period would silently lengthen for anyone whose approval landed on
 * the 29th–31st. We clamp to the LAST DAY of the target month instead (31 Jan + 1 month ⇒ 28 Feb, or 29
 * Feb in a leap year), which is the convention every statutory-period calculation in this codebase uses
 * and the only one that keeps a "1 month" period inside one month.
 *
 * Pure and UTC throughout — the caller has already reduced the approval instant to a YYYY-MM-DD string, so
 * there is no zone to get wrong here.
 */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const targetMonthIndex = m - 1 + n;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12; // 0-based, non-negative for negative n
  // Day 0 of the NEXT month is the last day of the target month — the leap-year-correct month length.
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDayOfTargetMonth);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * 296fc027 · THE ONE PLACE the expiry period is turned into a date. Three columns carry the period
 * (`expiryUnit` + `expiryDays` + `expiryMonths`) and exactly one function may read all three, so a caller
 * cannot accidentally do `addDays(grant, policy.expiryDays)` on a months-unit policy and produce a 3-day
 * expiry. `expiryUnit` defaults to 'days' on every existing row, so this reproduces the old arithmetic
 * byte-for-byte for every policy that predates the setting.
 *
 * The result is FROZEN onto the accrual by the caller and never re-derived — changing the period later
 * moves nothing already banked, which is existing behaviour this keeps deliberately.
 */
export function resolveExpiry(
  grantDate: string,
  policy: { expiryUnit?: ToilExpiryUnit | null; expiryDays: number; expiryMonths?: number | null },
): string {
  return (policy.expiryUnit ?? 'days') === 'months'
    ? addMonths(grantDate, policy.expiryMonths ?? 3)
    : addDays(grantDate, policy.expiryDays);
}

/**
 * 29246f3d stage 2 · THE ONE PLACE the company's Expiry Date Basis picks the date `resolveExpiry` counts from.
 *
 *  · 'approval_date' (the default, and every company's setting on release: owner decision D3) — the approval day,
 *    the 00307068 rule, so an unchanged company's expiry is byte-identical to before;
 *  · 'worked_date' — the day the overtime was worked;
 *  · 'applied_date' — the day the employee applied (`requested_on`). Where nobody applied (a manager's roster
 *    election, an HR-added credit) the caller passes the worked date, the only date in evidence: the same
 *    fallback `requested_on` itself already records.
 *
 * Pure: the caller has already reduced the approval instant to a Kuala Lumpur date.
 */
export function expiryAnchor(
  policy: { expiryBasis?: ToilExpiryBasis | null },
  dates: { workedDate: string; requestedOn: string; approvedOnDate: string },
): string {
  switch (policy.expiryBasis ?? 'approval_date') {
    case 'worked_date':
      return dates.workedDate;
    case 'applied_date':
      return dates.requestedOn;
    default:
      return dates.approvedOnDate;
  }
}
export const TOIL_EXPIRY_BASES: readonly ToilExpiryBasis[] = ['approval_date', 'worked_date', 'applied_date'];

/**
 * 29246f3d stage 2 · owner option (a), 21 December 2026: the expiry HR's Add Replacement Credit would freeze for a
 * credit granted on `today` for `workedDate`, under the company's rule. Nobody applied for an HR-added credit, so
 * Applied Date is the day worked (as on save, core/toil.ts bankToilCreditTx). `expired` is true when that date is
 * already before today: the form warns, and the save still grants it (the D2 refusal is for approvals only).
 */
export function hrGrantExpiry(
  policy: { expiryBasis?: ToilExpiryBasis | null; expiryUnit?: ToilExpiryUnit | null; expiryDays: number; expiryMonths?: number | null },
  workedDate: string,
  today: string,
): { expiresOn: string; expired: boolean } {
  const expiresOn = resolveExpiry(expiryAnchor(policy, { workedDate, requestedOn: workedDate, approvedOnDate: today }), policy);
  return { expiresOn, expired: expiresOn < today };
}
