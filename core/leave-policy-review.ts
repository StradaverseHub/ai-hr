/**
 * 9fc1a7ab (Stage 1) — REVIEW & ACTIVATE: the checks a leave type's policy is read against before it is offered to
 * employees and processed. Pure, so the Leave Policy tab, the activation guard in `archiveLeaveType` and the tests
 * read one definition.
 *
 * TWO KINDS OF FINDING, and the split is deliberately conservative:
 *
 *  · BLOCKING — the stored rule is one the engine cannot act on as written. Activation (`archiveLeaveType` with
 *    archived=false) is refused while any is present, so a new leave type, which starts inactive, stays inactive
 *    until they are fixed. Only states the editors themselves already refuse to save are blocking, so no figure or
 *    rule is invented here: an Event / Lifetime Quota cycle with no days per event, a custom rounding table with
 *    an error (the editor's own `roundingBandErrors`), an Earned Accrual method on a leave type that is not the
 *    Annual Leave (the refusal `setLeaveTypeRules` makes, judged by the same `isEarnedMethod` / `isEarnedAccrualType`),
 *    and a Maximum consecutive leave below the Minimum days per application (the refusal `updateLeaveType` makes).
 *  · WARNING — the policy works but probably not as intended: no leave cycle of its own (the company's is used), the
 *    earning method was never chosen (the type grants and earns nothing), no entitlement table in force, employees no
 *    table reaches, employees in two tables, a negative balance with no limit, and two consequences of the Minimum
 *    days per application under rules the engine already applies (see below). They are shown with a link to fix
 *    them and do not stop activation, because a leave type with no table (unpaid leave) or with the company's cycle
 *    is a real and working configuration today.
 *
 * Each finding names the step that fixes it, so the screen can link straight to it.
 */
import { roundingBandErrors } from './leave-compute';
import { isEarnedAccrualType, isEarnedMethod, leaveTypeIs } from './leave';
import { normalizeLeaveOverrideRules, resolveLeaveOverrideRule } from './leave-override';

/** `applicationLimits` is Application Limits (0a9934e0; on the Leave Policy page since 69d66f90), where the minimum and the maximums are edited. */
export type LeavePolicyStep = 'cycle' | 'earning' | 'carry' | 'balance' | 'application' | 'applicationLimits' | 'tables' | 'assignment';

export type LeavePolicyFinding = {
  /** Stable code; the screen's message key is `review.check.<code>`. */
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
  /** The statutory role and the code: together they say whether the type is the Annual Leave (`isEarnedAccrualType`). */
  role: string | null;
  code: string;
  accrualMethod: string | null;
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
  balanceSourceTypeId?: string | null;
  overrideRules?: unknown;
  /** b3a88b4c — the type follows Replacement Credit: its stored earning method and rounding shape nothing. */
  followsReplacementCredit?: boolean;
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
  if (r.yearCycleOverride === 'event' && !(Number(r.eventDaysPerEvent) > 0)) {
    out.push({ code: 'eventDaysMissing', severity: 'blocking', step: 'cycle' });
  }
  if (!r.followsReplacementCredit && r.roundingMethod === 'custom' && r.roundingBands != null && roundingBandErrors(r.roundingBands).length > 0) {
    out.push({ code: 'roundingInvalid', severity: 'blocking', step: 'earning' });
  }
  if (
    !r.followsReplacementCredit &&
    r.entitlementRoundingMethod === 'custom' &&
    r.entitlementRoundingBands != null &&
    roundingBandErrors(r.entitlementRoundingBands).length > 0
  ) {
    out.push({ code: 'entitlementRoundingInvalid', severity: 'blocking', step: 'earning' });
  }
  // Earned Accrual (Monthly, Daily, Yearly at the end of the year …) applies only to the Annual Leave:
  // `setLeaveTypeRules` refuses to set it on any other type, so activation refuses to start one that carries it.
  if (!r.followsReplacementCredit && isEarnedMethod(r.accrualMethod) && !isEarnedAccrualType({ role: r.role, code: r.code })) {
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

/** Every finding for the Review & Activate step: the blocking ones first, then the warnings. */
export function leavePolicyFindings(r: LeavePolicyRuleFacts, tables: LeavePolicyTableFacts): LeavePolicyFinding[] {
  const out = leavePolicyBlockingFindings(r);
  if (r.yearCycleOverride == null) out.push({ code: 'cycleNotChosen', severity: 'warning', step: 'cycle' });
  const noTableNeeded = tables.daysFromCredits === true && tables.tablesInForce === 0;
  if (r.accrualUnconfigured != null && !noTableNeeded) out.push({ code: 'earningNotChosen', severity: 'warning', step: 'earning' });
  // An Event / Lifetime Quota type grants per event, not from a table.
  if (r.yearCycleOverride !== 'event' && tables.tablesInForce === 0 && !noTableNeeded) {
    out.push({ code: 'noTableInForce', severity: 'warning', step: 'tables' });
  }
  if (tables.uncoveredEmployees > 0 && !noTableNeeded) {
    out.push({ code: 'employeesUncovered', severity: 'warning', step: 'assignment', count: tables.uncoveredEmployees });
  }
  if (tables.employeesInTwoTables > 0) {
    out.push({ code: 'employeesInTwoTables', severity: 'warning', step: 'assignment', count: tables.employeesInTwoTables });
  }
  if (r.allowNegativeBalance === true && r.maxNegativeBalance == null) {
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
  // A half-day application counts half a day, so a minimum above 0.5 refuses every one: Step 1's own warning
  // (`step1Rules.halfDayWarning`), restated here.
  if (min != null && min > 0.5 && (r.durations ?? []).some((d) => d === 'half_day_am' || d === 'half_day_pm')) {
    out.push({ code: 'minDaysRefusesHalfDay', severity: 'warning', step: 'applicationLimits' });
  }
  // PR 575 — an hourly application counts its hours over the standard 8-hour day (`hourlyLeaveDays`), on one date. A
  // minimum above one day asks for an hourly application longer than a working day: possible (up to 24 hours), so a
  // warning only. A minimum of one day or less is a lower bound on the hours, a setting HR may want.
  if (min != null && min > 1 && (r.durations ?? []).includes('hourly')) {
    out.push({ code: 'minDaysRefusesHourly', severity: 'warning', step: 'applicationLimits' });
  }
  // PR 575 — the submit guard (core/leave.ts) lets an application past a short balance or quota only by an enabled
  // insufficient-balance Override rule that splits it, or Allow Unpaid Leave; an Event / Lifetime Quota is a ceiling
  // that a negative balance never passes (`assertEventQuotaCovers`). So an event type whose days per event are fewer
  // than the minimum, with neither, refuses every application. Not refused at save, so a warning.
  const balanceRule = resolveLeaveOverrideRule(normalizeLeaveOverrideRules(r.overrideRules), 'insufficient_balance');
  const shortBalanceSplits = (balanceRule != null && balanceRule.action !== 'block') || (balanceRule == null && r.allowUnpaidLeave === true);
  const eventDays = r.eventDaysPerEvent == null ? null : Number(r.eventDaysPerEvent);
  if (min != null && r.yearCycleOverride === 'event' && eventDays != null && eventDays > 0 && eventDays < min && !shortBalanceSplits) {
    out.push({ code: 'minDaysAboveEventDays', severity: 'warning', step: 'cycle' });
  }
  // PR 575 — the same guard, for a table-based type measured against its own balance: when every band of every table
  // in force gives fewer days a year than the minimum, and nothing above lets a short balance through (an enabled
  // `block` rule takes precedence over a negative balance), an employee can apply only with days carried forward,
  // adjusted or overridden. Each can legitimately supply the days, so a warning that names them, never a refusal.
  const highest = tables.highestTableDays == null ? null : Number(tables.highestTableDays);
  if (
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

/**
 * ef42c78b — the Leave Policy step of the four-step bar is Completed when the leave cycle and the earning method have been
 * chosen and nothing blocks activation. Replacement Leave that follows Replacement Credit earns by credits, so no earning
 * method is asked of it.
 */
export function leavePolicyStepCompleted(r: LeavePolicyRuleFacts): boolean {
  return (
    r.yearCycleOverride != null &&
    (r.accrualUnconfigured == null || r.followsReplacementCredit === true) &&
    leavePolicyBlockingFindings(r).length === 0
  );
}

/** 9fc1a7ab — a duplicate is never the Annual Leave (no role, a new code), so `duplicateLeaveType` does not carry an
 *  Earned Accrual method over; the Duplicate confirmation says so before it is pressed. */
export function duplicateDropsEarnedMethod(accrualMethod: string | null | undefined): boolean {
  return isEarnedMethod(accrualMethod);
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
  earnedMethodNotAnnual: 'Earned Accrual applies only to your Annual Leave; choose an entitlement-based earning method',
  minDaysAboveMaxConsecutive: '“Maximum consecutive leave” cannot be less than “Minimum days per application”',
};

/** Thrown by `archiveLeaveType` when a leave type is restored (activated) with a blocking finding. */
export class LeavePolicyActivationError extends Error {
  constructor(public readonly findings: LeavePolicyFinding[]) {
    super(
      `This leave type cannot be made active yet: ${findings
        .map((f) => BLOCKING_TEXT_EN[f.code] ?? f.code)
        .join('; ')}. Fix it on the Leave Policy tab (Review & Activate), then make it active.`,
    );
    this.name = 'LeavePolicyActivationError';
  }
}
