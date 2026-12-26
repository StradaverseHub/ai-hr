/**
 * a4c7243d stage 3 — EARNED TO DATE, EXPLAINED IN ITS OWN EARNING METHOD'S WORDS.
 *
 * Pure and display-only. Every number here is one the breakdown read returned from the accrual engine's own
 * kernel (`derivation.earned.byRule`, built by `earnedByRuleAt` / `earnedDailyWorking` / `earnedPeriodWorking`
 * in core/leave.ts) or the credited figure the screen already shows. Nothing is multiplied or divided here: the
 * working is the kernel's operands printed beside the kernel's result, so the sentence and the figure cannot
 * disagree.
 *
 * The daily method prints "20.00 ÷ 365 × 91 days = 4.99"; monthly and quarterly print their own period rule;
 * yearly and year-end name the date they earn on. Never the daily formula for another method.
 */
import type { LeaveSummaryDerivation } from './leave-summary-explain';

type ByRule = NonNullable<LeaveSummaryDerivation['earned']['byRule']>;
type Method = LeaveSummaryDerivation['earned']['method'];

export type EarnedWorking =
  | { kind: 'daily'; annual: number; yearDays: number; serviceDays: number; from: string; result: number }
  | { kind: 'monthly'; annual: number; months: number; creditDay: number; from: string; result: number }
  | { kind: 'quarterly'; annual: number; quarters: number; from: string; result: number }
  | { kind: 'yearly'; annual: number; result: number }
  | { kind: 'yearly_end'; annual: number; result: number }
  /** 7ee0135e — two entitlement tables in one leave year: what each gives by the date, whatever the earning method. */
  | { kind: 'benefit_date'; parts: NonNullable<ByRule['benefitDate']>['parts']; legalMinimumUsed: boolean; result: number };

export type EarnedExplanation = {
  working: EarnedWorking;
  /** The rule's figure after the leave type's Earned to Date rounding, when that rounding changed it. */
  roundedTo: number | null;
  /** Earned by the rule on `asOf` (rounded as credited). */
  earnedByRule: number;
  asOf: string;
  /** Credited so far: the Earned to Date figure the screen already shows. */
  credited: number;
  /** The two figures differ (before a credit day, or before the accrual run reaches the date). */
  differs: boolean;
  /** The next date the rule's figure grows this leave year; null ⇒ none. */
  nextCreditOn: string | null;
  /** The leave type's Maximum Balance, which can hold the credit below the rule. */
  maxBalanceDays: number | null;
};

/** null ⇒ nothing to explain: not an earned method, or the read did not resolve the rule (a2c first year). */
export function earnedToDateExplanation(
  method: Method,
  byRule: LeaveSummaryDerivation['earned']['byRule'] | undefined,
  credited: number,
): EarnedExplanation | null {
  if (!byRule || method == null || method === 'up_front') return null;
  const working = workingFor(method, byRule);
  if (!working) return null;
  return {
    working,
    roundedTo: byRule.figure !== byRule.raw ? byRule.figure : null,
    earnedByRule: byRule.figure,
    asOf: byRule.asOf,
    credited,
    differs: Math.abs(byRule.figure - credited) >= 0.005,
    nextCreditOn: byRule.nextChangeOn,
    maxBalanceDays: byRule.maxBalanceDays,
  };
}

function workingFor(method: Exclude<Method, null | 'up_front'>, b: ByRule): EarnedWorking | null {
  if (b.benefitDate) return { kind: 'benefit_date', ...b.benefitDate, result: b.raw };
  switch (method) {
    case 'earned_daily':
      return b.daily ? { kind: 'daily', annual: b.annualDays, yearDays: b.daily.yearDays, serviceDays: b.daily.serviceDays, from: b.daily.from, result: b.raw } : null;
    case 'earned_monthly':
      return b.periods ? { kind: 'monthly', annual: b.annualDays, months: b.periods.earned, creditDay: b.periods.creditDay, from: b.periods.from, result: b.raw } : null;
    case 'earned_quarterly':
      return b.periods ? { kind: 'quarterly', annual: b.annualDays, quarters: b.periods.earned, from: b.periods.from, result: b.raw } : null;
    case 'earned_yearly':
      return { kind: 'yearly', annual: b.annualDays, result: b.raw };
    case 'earned_yearly_end':
      return { kind: 'yearly_end', annual: b.annualDays, result: b.raw };
  }
}
