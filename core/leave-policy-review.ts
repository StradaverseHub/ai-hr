/**
 * 9fc1a7ab (Stage 1) — the checks a leave type's policy is read against before it is offered to employees and processed.
 * Pure, so the activation guard in `archiveLeaveType`, the step bar's states and the tests read one definition.
 *
 * 565e61c4 — the Review & Activate page, which listed them, is gone. The blocking ones are said where an administrator
 * makes the leave type active (the Active/Inactive switch); the warnings are not shown on another screen (its D3).
 *
 * TWO KINDS OF FINDING, and the split is deliberately conservative:
 *
 *  · BLOCKING — the stored rule is one the engine cannot act on as written. Activation (`archiveLeaveType` with
 *    archived=false) is refused while any is present, so a new leave type, which starts inactive, stays inactive
 *    until they are fixed. Only states the editors themselves already refuse to save are blocking, so no figure or
 *    rule is invented here: an Event / Lifetime Quota cycle with no days per event, a custom rounding table with
 *    an error (the editor's own `roundingBandErrors`), an earned method that is not in use, so that no run would give
 *    a day (54667f1a: `earningNotInUse`, the question every run asks), and a Maximum consecutive leave below the Minimum days per application (the refusal `updateLeaveType` makes).
 *  · WARNING — the policy works but probably not as intended: no leave cycle of its own (the company's is used), the
 *    earning method was never chosen (the type grants and earns nothing), no entitlement table in force, employees no
 *    table reaches, employees in two tables, a negative balance with no limit, and two consequences of the Minimum
 *    days per application under rules the engine already applies (see below). They do not stop activation, because a
 *    leave type with no table (unpaid leave) or with the company's cycle is a real and working configuration today.
 *
 * Each finding names the step that fixes it, which is the step whose state it takes away.
 */
import { roundingBandErrors } from './leave-compute';
import { leaveTypeIs } from './leave';
import { normalizeLeaveOverrideRules, resolveLeaveOverrideRule } from './leave-override';
import { leaveDurationRuleOf } from '../lib/leave-durations';
import { earningNotInUse } from '../lib/leave-earning';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';

/** `applicationLimits` is Application Limits (0a9934e0; on Application Rules since 565e61c4), where the minimum and the maximums are edited. */
export type LeavePolicyStep = 'cycle' | 'earning' | 'carry' | 'balance' | 'application' | 'applicationLimits' | 'tables' | 'assignment';

export type LeavePolicyFinding = {
  /** Stable code; the words of a blocking one are `review.checkText.<code>`. */
  code:
    | 'eventDaysMissing'
    | 'roundingInvalid'
    | 'entitlementRoundingInvalid'
    | 'earnedMethodNotAnnual'
    | 'minDaysAboveMaxConsecutive'
    | 'cycleNotChosen'
    | 'earningNotChosen'
    | 'noTableInForce'
    | 'employeesUncovered'
    | 'employeesInTwoTables'
    | 'negativeWithoutLimit'
    | 'minDaysAboveYearLimit'
    | 'minDaysRefusesHalfDay'
    | 'minDaysRefusesHourly'
    | 'minDaysAboveEventDays'
    | 'minDaysAboveTables';
  severity: 'blocking' | 'warning';
  step: LeavePolicyStep;
  /** A count the message quotes, where it has one. */
  count?: number;
};

/** The leave type columns the checks read. All of them are on `leave_type`; nothing is read from a second store. */
export type LeavePolicyRuleFacts = {
  /** The statutory role and the code: together they say which leave the type is (`leaveTypeIs`). */
  role: string | null;
  code: string;
  accrualMethod: string | null;
  /** 54667f1a — with the columns around it, whether a stored earned method is in use (lib/leave-earning.ts). */
  earningChangedAt: Date | null;
  followReplacementCredit: boolean;
  yearCycleOverride: string | null;
  eventDaysPerEvent: number | null;
  accrualUnconfigured: unknown;
  roundingMethod: string | null;
  roundingBands: unknown;
  entitlementRoundingMethod: string | null;
  entitlementRoundingBands: unknown;
  allowNegativeBalance: boolean | null;
  maxNegativeBalance: number | null;
  /** 0a9934e0 stage 1 (migration 10170) — Minimum days per application; null is no minimum. */
  minDaysPerApplication: number | null;
  /** Maximum consecutive leave (c6ffa725); null is unlimited. */
  maxConsecutiveDays: number | null;
  /** Application Limits' maximum days per leave year (c6ffa725); null is unlimited. */
  maxDaysPerLeaveYear: number | null;
  /** The durations an application may take (full day, half day AM/PM, hourly). */
  durations: readonly string[] | null;
  /** PR 575 — the ways an application gets past a balance (or quota) shorter than it, in the order the submit guard
   *  tries them: an enabled insufficient-balance Override rule (`split_unpaid` lets it through, `block` refuses),
   *  Allow Unpaid Leave, then (not for an event quota) a negative balance. A type that borrows another type's balance
   *  (`balanceSourceTypeId`) is measured against that type's balance, not its own tables. Absent reads as not set. */
  allowUnpaidLeave?: boolean | null;
  balanceSourceTypeId: string | null;
  overrideRules?: unknown;
  /** b3a88b4c — the type follows Replacement Credit and the account has it: its stored earning method and rounding shape nothing. */
  followsReplacementCredit?: boolean;
  /** ea12f4c1 — 'none' is a No Balance type: its cycle, earning, balance and tables are not shown, so nothing kept there
   *  is checked. Absent reads as Balance-Based. */
  entitlementType?: string | null;
  /** d5444f97 — its days may be unpaid and no pay item is named for them. Asked for by the step, never by activation. */
  unpaidPayItemMissing?: boolean;
};

/** What the Entitlement Table step already knows about the type, as at today. */
export type LeavePolicyTableFacts = {
  tablesInForce: number;
  uncoveredEmployees: number;
  employeesInTwoTables: number;
  /** PR 575 — the most days a year any band of a table in force gives (`serviceBands[].days`, already in memory);
   *  null or absent when no table is in force or the figure is not known, and then nothing is judged from it. */
  highestTableDays?: number | null;
  /** b3a88b4c — Replacement Leave on an account with Replacement Credit: its days come from credits, so having no table is
   *  how it should be. */
  daysFromCredits?: boolean;
};

/** The findings that refuse activation. Read only from the leave type's own columns. */
export function leavePolicyBlockingFindings(r: LeavePolicyRuleFacts): LeavePolicyFinding[] {
  const out: LeavePolicyFinding[] = [];
  // ea12f4c1 — the cycle, the earning method and the rounding of a No Balance type shape nothing and HR cannot see them.
  // Its Application Rules are in force like any other's, so their check below stays.
  const noBalance = leaveTypeHasNoBalance(r);
  if (!noBalance && r.yearCycleOverride === 'event' && !(Number(r.eventDaysPerEvent) > 0)) {
    out.push({ code: 'eventDaysMissing', severity: 'blocking', step: 'cycle' });
  }
  if (!noBalance && !r.followsReplacementCredit && r.roundingMethod === 'custom' && r.roundingBands != null && roundingBandErrors(r.roundingBands).length > 0) {
    out.push({ code: 'roundingInvalid', severity: 'blocking', step: 'earning' });
  }
  if (
    !noBalance &&
    !r.followsReplacementCredit &&
    r.entitlementRoundingMethod === 'custom' &&
    r.entitlementRoundingBands != null &&
    roundingBandErrors(r.entitlementRoundingBands).length > 0
  ) {
    out.push({ code: 'entitlementRoundingInvalid', severity: 'blocking', step: 'earning' });
  }
  // 54667f1a — an earned method that no run uses gives nobody a day: one stored before other leave could earn over the year,
  // or one on a type whose days are not earned over a year. HR chooses an earning method; activation does not start one.
  if (!noBalance && !r.followsReplacementCredit && earningNotInUse({ ...r, entitlementType: r.entitlementType ?? null })) {
    out.push({ code: 'earnedMethodNotAnnual', severity: 'blocking', step: 'earning' });
  }
  // 0a9934e0 stage 1 — `updateLeaveType` refuses to save a Maximum consecutive leave below the Minimum days per
  // application, comparing the two figures as stored (no Emergency exemption there, so none here either).
  if (r.minDaysPerApplication != null && r.maxConsecutiveDays != null && r.maxConsecutiveDays < r.minDaysPerApplication) {
    out.push({ code: 'minDaysAboveMaxConsecutive', severity: 'blocking', step: 'applicationLimits' });
  }
  return out;
}

/** The minimum the engine applies, as `assertMinDaysPerApplication` reads it: none when unset, not positive, or on
 *  the Emergency Leave (exempt, like backdating). */
function appliedMinDays(r: LeavePolicyRuleFacts): number | null {
  if (r.minDaysPerApplication == null || leaveTypeIs({ role: r.role, code: r.code }, 'emergency')) return null;
  const min = Number(r.minDaysPerApplication);
  return Number.isFinite(min) && min > 0 ? min : null;
}

/** Every finding: the blocking ones first, then the warnings. */
export function leavePolicyFindings(r: LeavePolicyRuleFacts, tables: LeavePolicyTableFacts): LeavePolicyFinding[] {
  const out = leavePolicyBlockingFindings(r);
  // ea12f4c1 — a No Balance type has no cycle, earning method, table or balance to warn about; the warnings about its
  // Minimum days per application against the leave-year limit and the durations below still apply.
  const noBalance = leaveTypeHasNoBalance(r);
  if (!noBalance && r.yearCycleOverride == null) out.push({ code: 'cycleNotChosen', severity: 'warning', step: 'cycle' });
  const noTableNeeded = noBalance || (tables.daysFromCredits === true && tables.tablesInForce === 0);
  if (r.accrualUnconfigured != null && !noTableNeeded) out.push({ code: 'earningNotChosen', severity: 'warning', step: 'earning' });
  // An Event / Lifetime Quota type grants per event, not from a table.
  if (r.yearCycleOverride !== 'event' && tables.tablesInForce === 0 && !noTableNeeded) {
    out.push({ code: 'noTableInForce', severity: 'warning', step: 'tables' });
  }
  if (tables.uncoveredEmployees > 0 && !noTableNeeded) {
    out.push({ code: 'employeesUncovered', severity: 'warning', step: 'assignment', count: tables.uncoveredEmployees });
  }
  if (!noBalance && tables.employeesInTwoTables > 0) {
    out.push({ code: 'employeesInTwoTables', severity: 'warning', step: 'assignment', count: tables.employeesInTwoTables });
  }
  if (!noBalance && r.allowNegativeBalance === true && r.maxNegativeBalance == null) {
    out.push({ code: 'negativeWithoutLimit', severity: 'warning', step: 'balance' });
  }
  const min = appliedMinDays(r);
  // Every application counts at least the minimum (`assertMinDaysPerApplication`), and the leave-year limit refuses
  // any one application that counts more than it (`enforceLeaveYearApplicationLimit`, on the same counted days), so
  // a limit below the minimum refuses every application. Not refused at save, so a warning.
  const yearLimit = r.maxDaysPerLeaveYear == null ? null : Number(r.maxDaysPerLeaveYear);
  if (min != null && yearLimit != null && yearLimit > 0 && yearLimit < min) {
    out.push({ code: 'minDaysAboveYearLimit', severity: 'warning', step: 'applicationLimits' });
  }
  // A half-day application counts half a day, so a minimum above 0.5 refuses every one. 54667f1a: the minimum decides the
  // durations, so this and the next one can only stand on a leave type that kept its own (lib/leave-durations.ts).
  const allowed = leaveDurationRuleOf(r).durations;
  if (min != null && min > 0.5 && (allowed.includes('half_day_am') || allowed.includes('half_day_pm'))) {
    out.push({ code: 'minDaysRefusesHalfDay', severity: 'warning', step: 'applicationLimits' });
  }
  // PR 575 — an hourly application counts its hours over the standard 8-hour day (`hourlyLeaveDays`), on one date. A
  // minimum above one day asks for an hourly application longer than a working day: possible (up to 24 hours), so a
  // warning only. A minimum of one day or less is a lower bound on the hours, a setting HR may want.
  if (min != null && min > 1 && allowed.includes('hourly')) {
    out.push({ code: 'minDaysRefusesHourly', severity: 'warning', step: 'applicationLimits' });
  }
  // PR 575 — the submit guard (core/leave.ts) lets an application past a short balance or quota only by an enabled
  // insufficient-balance Override rule that splits it, or Allow Unpaid Leave; an Event / Lifetime Quota is a ceiling
  // that a negative balance never passes (`assertEventQuotaCovers`). So an event type whose days per event are fewer
  // than the minimum, with neither, refuses every application. Not refused at save, so a warning.
  const balanceRule = resolveLeaveOverrideRule(normalizeLeaveOverrideRules(r.overrideRules), 'insufficient_balance');
  const shortBalanceSplits = (balanceRule != null && balanceRule.action !== 'block') || (balanceRule == null && r.allowUnpaidLeave === true);
  const eventDays = r.eventDaysPerEvent == null ? null : Number(r.eventDaysPerEvent);
  if (!noBalance && min != null && r.yearCycleOverride === 'event' && eventDays != null && eventDays > 0 && eventDays < min && !shortBalanceSplits) {
    out.push({ code: 'minDaysAboveEventDays', severity: 'warning', step: 'cycle' });
  }
  // PR 575 — the same guard, for a table-based type measured against its own balance: when every band of every table
  // in force gives fewer days a year than the minimum, and nothing above lets a short balance through (an enabled
  // `block` rule takes precedence over a negative balance), an employee can apply only with days carried forward,
  // adjusted or overridden. Each can legitimately supply the days, so a warning that names them, never a refusal.
  const highest = tables.highestTableDays == null ? null : Number(tables.highestTableDays);
  if (
    !noBalance &&
    min != null &&
    r.yearCycleOverride !== 'event' &&
    tables.tablesInForce > 0 &&
    highest != null &&
    highest < min &&
    !shortBalanceSplits &&
    (balanceRule != null || r.allowNegativeBalance !== true) &&
    r.balanceSourceTypeId == null
  ) {
    out.push({ code: 'minDaysAboveTables', severity: 'warning', step: 'tables' });
  }
  return out;
}

/** 565e61c4 — whether a finding is fixed on Application Rules rather than on Leave Policy. */
const onApplicationRules = (f: LeavePolicyFinding) => f.step === 'application' || f.step === 'applicationLimits';

/**
 * ef42c78b — the Leave Policy step of the bar is Completed when the leave cycle and the earning method have been chosen and
 * nothing on that step blocks activation. Replacement Leave that follows Replacement Credit earns by credits, so no earning
 * method is asked of it. 565e61c4: what blocks on Application Rules is that step's own state. d5444f97: a leave type whose days
 * may be unpaid has named their pay item; for a No Balance one, which has no cycle and earns nothing, that is all there is.
 */
export function leavePolicyStepCompleted(r: LeavePolicyRuleFacts): boolean {
  if (r.unpaidPayItemMissing) return false;
  return (
    (leaveTypeHasNoBalance(r) || (r.yearCycleOverride != null && (r.accrualUnconfigured == null || r.followsReplacementCredit === true))) &&
    leavePolicyBlockingFindings(r).every(onApplicationRules)
  );
}

/** 565e61c4 — the Application Rules step is Completed unless a rule on it blocks activation. Every rule there has a working
 *  answer when nothing is entered (no limit, not required), so nothing else is asked of it. */
export function leaveApplicationStepCompleted(r: LeavePolicyRuleFacts): boolean {
  return !leavePolicyBlockingFindings(r).some(onApplicationRules);
}

/** Activation is allowed when nothing blocks it. */
export function leavePolicyMayActivate(findings: readonly LeavePolicyFinding[]): boolean {
  return !findings.some((f) => f.severity === 'blocking');
}

/** The service's English wording of each blocking finding (the screen words every finding from its catalogues). */
const BLOCKING_TEXT_EN: Partial<Record<LeavePolicyFinding['code'], string>> = {
  eventDaysMissing: 'the Event / Lifetime Quota cycle has no days per event',
  roundingInvalid: 'the custom rounding table has an error',
  entitlementRoundingInvalid: 'the custom entitlement rounding table has an error',
  earnedMethodNotAnnual: 'its Earning Method is not in use, so nobody gets days; choose an Earning Method',
  minDaysAboveMaxConsecutive: '“Maximum consecutive leave” cannot be less than “Minimum days per application”',
};

/** Thrown by `archiveLeaveType` when a leave type is restored (activated) with a blocking finding. */
export class LeavePolicyActivationError extends Error {
  constructor(public readonly findings: LeavePolicyFinding[]) {
    super(
      `This leave type cannot be made active yet: ${findings
        .map((f) => BLOCKING_TEXT_EN[f.code] ?? f.code)
        .join('; ')}. Fix it, then make it active.`,
    );
    this.name = 'LeavePolicyActivationError';
  }
}
