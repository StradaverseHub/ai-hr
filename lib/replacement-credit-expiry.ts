/**
 * Board 29246f3d stage 2 · THE Replacement Credit expiry arithmetic, in one pure module that the server
 * (core/toil.ts, which re-exports every function here) and HR's Add Replacement Credit form both read, so
 * the warning the form shows and the date the grant freezes cannot drift apart. No database, no zone: every
 * caller has already reduced its instants to Kuala Lumpur YYYY-MM-DD strings through lib/hr-date.
 */
import type { ToilExpiryBasis, ToilExpiryUnit } from '@/db/schema';

const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The last day of a month, `month` counted from 1. */
const lastDayOf = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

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
  const day = Math.min(d, lastDayOf(targetYear, targetMonth + 1));
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The expiry rule of one company, as `toil_policy` holds it: a unit, and the figures of that unit. */
export type ReplacementCreditExpiryRule = {
  expiryUnit?: ToilExpiryUnit | null;
  expiryDays: number;
  expiryMonths?: number | null;
  /** Set exactly when the unit is 'fixed_date' (the CHECK of migration 10590). */
  expiryFixedMonth?: number | null;
  expiryFixedDay?: number | null;
};

/** cc6006e7 stage 3 · whether a day and a month exist together in some year. 29 February does (leap years); 31 April does not. */
export function isRealMonthDay(month: unknown, day: unknown): boolean {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  const [m, d] = [month as number, day as number];
  return m >= 1 && m <= 12 && d >= 1 && d <= lastDayOf(2024, m); // 2024 is a leap year
}

/**
 * cc6006e7 stage 3 · THE NEXT FIXED DATE: the first such day and month ON OR AFTER `basisDate`, so a basis date that is the
 * fixed date itself answers that same day, and the day after it answers next year's.
 *
 * 29 FEBRUARY IN A YEAR WITHOUT ONE IS 28 FEBRUARY: the last real day of the month, the convention `addMonths` above and
 * leave carry forward already use, and the settings page says so. It is clamped per year, so 29 February stays 29 February
 * in a leap year, and a basis date of 28 February 2027 answers that same day.
 */
export function nextFixedDate(basisDate: string, month: number | null | undefined, day: number | null | undefined): string {
  if (!isRealMonthDay(month, day)) throw new Error('This expiry rule has no real day and month, so no expiry date can be worked out.');
  const inYear = (year: number) =>
    `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(day!, lastDayOf(year, month!))).padStart(2, '0')}`;
  const year = Number(basisDate.slice(0, 4));
  return inYear(year) >= basisDate ? inYear(year) : inYear(year + 1);
}

/**
 * 296fc027 · THE ONE PLACE the expiry rule is turned into a date. Five columns carry the rule (`expiryUnit`, `expiryDays`,
 * `expiryMonths`, `expiryFixedMonth`, `expiryFixedDay`) and exactly one function may read them, so a caller cannot
 * accidentally do `addDays(grant, policy.expiryDays)` on a months-unit policy and produce a 3-day expiry. `expiryUnit`
 * defaults to 'days' on every existing row, so this reproduces the old arithmetic byte-for-byte for every policy that
 * predates the setting.
 *
 * A UNIT THIS VERSION DOES NOT KNOW IS REFUSED, never read as days: the version before 'fixed_date' did read it so, and
 * migration 10590 had to stop it in the database.
 *
 * The result is FROZEN onto the accrual by the caller and never re-derived — changing the rule later moves nothing already
 * banked, which is existing behaviour this keeps deliberately.
 */
export function resolveExpiry(basisDate: string, policy: ReplacementCreditExpiryRule): string {
  const unit = policy.expiryUnit ?? 'days';
  switch (unit) {
    case 'days':
      return addDays(basisDate, policy.expiryDays);
    case 'months':
      return addMonths(basisDate, policy.expiryMonths ?? 3);
    case 'fixed_date':
      return nextFixedDate(basisDate, policy.expiryFixedMonth, policy.expiryFixedDay);
    default:
      throw new Error(`This version cannot work out an expiry date in "${String(unit satisfies never)}".`);
  }
}

/**
 * cc6006e7 stage 3 · the rule as the `toil.accrued` event records it beside the date it gave, for the details panel. Only the
 * figures of the unit in use: the others said nothing about this credit.
 */
export type RecordedExpiryRule = { unit: 'days' | 'months'; count: number } | { unit: 'fixed_date'; month: number; day: number };
export function recordedExpiryRule(policy: ReplacementCreditExpiryRule): RecordedExpiryRule {
  const unit = policy.expiryUnit ?? 'days';
  if (unit === 'fixed_date') return { unit, month: policy.expiryFixedMonth!, day: policy.expiryFixedDay! };
  return { unit, count: unit === 'months' ? (policy.expiryMonths ?? 3) : policy.expiryDays };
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
export const TOIL_EXPIRY_UNITS: readonly ToilExpiryUnit[] = ['days', 'months', 'fixed_date'];

/**
 * 29246f3d stage 2 · owner option (a), 21 December 2026: the expiry HR's Add Replacement Credit would freeze for a
 * credit granted on `today` for `workedDate`, under the company's rule. Nobody applied for an HR-added credit, so
 * Applied Date is the day worked (as on save, core/toil.ts bankToilCreditTx). `expired` is true when that date is
 * already before today: the form warns, and the save still grants it (the D2 refusal is for approvals only).
 */
export function hrGrantExpiry(
  policy: ReplacementCreditExpiryRule & { expiryBasis?: ToilExpiryBasis | null },
  workedDate: string,
  today: string,
): { expiresOn: string; expired: boolean } {
  const expiresOn = resolveExpiry(expiryAnchor(policy, { workedDate, requestedOn: workedDate, approvedOnDate: today }), policy);
  return { expiresOn, expired: expiresOn < today };
}
