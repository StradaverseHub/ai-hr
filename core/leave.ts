import type {AssignedApprovalMetadata} from '../lib/assigned-work';
/**
 * Leave services. Balance is the signed sum of the append-only leave_ledger
 * (accrual +, debit −, adjustment ±). Approval checks projected balance and writes
 * the debit + status flip + event atomically in one transaction.
 */
// `isNotNull` and `ne` left with the expireAgedLeave sweep (c459bff9) — it was the only caller of either.
import {INFORMATION_LEAVE_FIELDS} from '../lib/information-correction';
import { aliasedTable, and, asc, desc, eq, gt, gte, inArray, isNull, like, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { randomUUID, createHash } from 'node:crypto';
import {cancellationSplitGroupSql} from './leave-group-origin-sql';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import type { OwnLeaveInputs } from './own-leave-inputs';
import { sharedReadWindow, sharedSnapshotValue } from '../db/shared-read';
import { sharedCalendarWindowInputs, stagedHomeReads, type CalendarWindowInputs } from './calendar-window-inputs';
import { displayedLeavePresence, leaveEdgePresenceFlagSql } from './leave-edge-presence';
import {assertReadCompositionPrincipalTx} from './read-composition-principal';
import { lockAccessConfigurationTx, lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { assertLeaveDependenciesOwnedTx, lockLeaveDependenciesTx, lockLeaveDependenciesWaitTx, lockLeaveDependencyReadConfigurationTx, LeaveDependencyUnavailable } from './leave-dependency-lock';
import { dailyLeaveScheduleSql, dailyScheduleSince, type DailyLeaveSchedule } from './leave-daily-schedule';
import { leaveProrationRulesSql } from './leave-proration-rules';
import { daysEmployedBetween, leaveYearShareRule, proratedDays, prorationMethodApplies, prorationRulesWithCycle, type LeaveShareEmployee, type LeaveYearShareRule } from '../lib/leave-proration';
import { appendEvent, actorOf, type Actor } from '../db/events';
import { administersCompanySql, adminStandingTx, adminStandingsTx, assertCanDecide, assertAssignedWorkPrincipalTx, canDecideSql, decideByRoleForKnownSubject, decideSelfSql, isApprovalDecisionRefusal, isCallerOwnEmploymentSql, subjectPersonIdsTx, type AdministersSql, type AdminStanding, type TaskCallerSql } from './approvals';
import {assertMyTeamSubjectTx} from './my-team-scope';
import type {MyTeamQuery} from '../lib/my-team-types';
import { scopeOf } from '../lib/delegation-scope';
import { isDatabaseError } from '../lib/db-error';
import { isAdmin, isGroupAdmin, hasGrantFor, withEffectiveGrants } from '../lib/authz-model';
// 5206539f — the pure "does this caller hold this key" decision (defaults ∘ tenant overrides ∘ company
// overrides). Taken from the lib/ leaf rather than from core/payroll.ts's resolvePayrollPermission, which
// is the same decision wrapped in a query: importing it would pull the whole payroll kernel into every
// leave request path for fifteen lines of SELECT.
import { decidePayrollPermission } from '../lib/payroll-permissions';
import {calendarWindowDates} from '../lib/calendar-window';
import { LEAVE_TYPE_ROLES, leaveTypeIs, type LeaveTypeRole } from '../lib/leave-type-role';
import { leaveMinimumOf, leaveTypeAllowsDuration, meetsLeaveMinimum, type LeaveDurationSource } from '../lib/leave-durations';
import { leaveTypeEveryDayUnpaid, leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import { leaveRecordedPaidWithoutBalance } from '../lib/leave-recorded-days';
import { daysFromBalanceSql } from './leave-recorded-days';
import { noEntitlementReason, type GenerationReasonDetail } from '../lib/leave-generation-status';
import { EARNED_METHODS, creditRunCovers, daysGivenBeforeEarning, earningNotInUse, earnsOverYear, isEarnedMethod, type GivenDays, type LeaveEarningRow } from '../lib/leave-earning';
import {
  approversOf,
  FIXED_LEVEL_KINDS,
  LEVEL_KINDS,
  resolveApprovalDecision,
  sanitizeApprovalLevels,
  type ApprovalApprover,
  type ApprovalDecision,
  type ApprovalDecisionSource,
  type ApprovalLevel,
} from './leave-approval-policy';
import { approvalSourcesOf, expandApprovalChain, expandLevelToSteps, isAskedTogether, placeApprovalSteps, superiorDepthOf, type ApprovalStepPlace } from '../lib/leave-approval-kinds';
// bf9cab9e — the people above an employee: the one walk every Direct Superior level reads.
import { assertHigherSuperiorTx, HIGHER_SUPERIOR_REFUSALS, higherSuperiorDecisionSql, isHigherSuperiorSql, leaveSuperiorsTx } from './leave-superiors';
import { LEAVE_WORKFLOW_ORDER_IN_USE } from './leave-approval-cutover';
import { resolveLeaveRuleDecisionTx, subjectAsOf } from './leave-approval-rules';
import { recordLeaveWorkflowUseTx, resolveLeaveWorkflowDecisionTx } from './leave-workflow-order';
// ba72bef2 — the approval workflow a leave type chose for itself, asked before the assignments.
import { leaveTypeWorkflowDecision, leaveTypeWorkflowSql } from './leave-type-workflow';
import { resolveLeaveReasonForApplicationTx } from './leave-reason';
import { leaveReasonSettingOf } from '../lib/leave-reason-choice';
// 10420 — an approver outside the reporting line: what waits for them, and the decision turn the deciders run inside.
import { inLeaveDecisionTurnTx, inStandInTurn, outsideDateRange, outsideLeaveWaitingSql, outsideTurnPayload } from './leave-outside-approver';
// 60c7dca0 — Request on Behalf / Approve on Behalf: the permission, approver resolution and acting-label leaf.
import { currentLeaveApproversTx, leaveActingPayload, leaveOnBehalfCompaniesTx, LeaveOnBehalfError, leaveOnBehalfPersonTx, leaveStepApproversSql, ordinaryLeaveActingTx, type LeaveActing } from './leave-on-behalf';
// bf9cab9e — whose turn it is, and which of the open steps one decision closes: the application's one definition of both.
import { leaveStepLevels, openLeaveSteps, stepsOfOneDecision, type LeaveStepState, type OpenStepApprover } from '../lib/leave-open-steps';
// r293 phase 3 — "no longer an active employment" is the SAME predicate every screen's status badge
// derives from; a fixed-approver warning that used its own rule would disagree with the profile it points at.
import { isEmploymentEnded } from './employment-status';
import { storedLeaveCcSources, type LeaveCcRecipient, type LeaveCcSource } from '../lib/leave-approval-cc';
import type { LeaveApprovalFlowQuestion, LeaveFlowApprover, LeaveFlowPart, LeaveFlowRole } from '../lib/leave-approval-flow';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addCalendarDays } from '../lib/hr-date-calendar';
import { dayBefore } from '../lib/leave-benefit-date';
import { leaveBenefitDatesByEmploymentTx } from './leave-benefit-date-row';
// d272834b — the option sets the eligibility PICKER offers, needed by `eligibilityRuleList` below. A LEAF
// client-safe module on purpose: `core/admin.ts` (the write validator) imports THIS file, so the arrow
// cannot be reversed, and the picker itself is a client component that can reach neither. See the header
// of ELIGIBILITY_GENDERS for why all three read from one place.
import { ELIGIBILITY_GENDERS, MARITAL_STATUSES } from '../lib/person-vocabulary';
// 35b7af0a group 3 — the whole-year calendar counters, defined in a CLIENT-SAFE module and re-exported
// below (see the note beside that export). Imported here so every use INSIDE this file keeps binding the
// same function, and so `@/core/leave` stays their public server-side door.
import { serviceYearsAt, completedYearsAt } from '../lib/completed-years';
// 46afcc48 — the shared group's CYCLE, stated once. The window below used to be spelled inline here; the
// Leave tab's new group figure must count over exactly the same one, and two spellings of "the group's
// year" is how a displayed number and an enforcement verdict start disagreeing. Behaviour is unchanged:
// the helper returns the same calendar-year pair this function has always built.
import { sharedGroupCycleWindow } from '../lib/leave-groups';
// 3fb1a611 fix pass — Leave Credit's r299 changes apply only while the tenant has the paid `toil` module.
import { leaveCreditRegisterLive } from './leave-credit-live';
import { followingLeaveTypeIdsTx, replacementLeaveAudienceForTypesTx } from './replacement-leave-link';
// 3fb1a611 (r299) — the register INVERSE arrived: an approved Replacement Leave can now be cancelled, because
// the credit it used is given back to the register as well as the day to the ledger (restoreReplacementLeaveTx).
import {
  assertReplacementLeaveRestorableTx,
  // r301 (83511d3b) — the split lineage walk (leave-request.split → splitFromRequestId). Named for the credit
  // consumption it was written for; a cancellation uses the same walk to find the request holding the chain.
  consumptionRootRequestIdTx,
  consumeReplacementLeaveTx,
  employmentHoldsCreditsTx,
  replacementExpiringSoonTx,
  ReplacementLeaveRestoreBlockedError,
  restoreReplacementLeaveTx,
  type RestoreBlock,
} from './toil';
import {
  holidayDatesFor,
  effectiveHolidayState,
  readHolidayCompletenessWarnings,
  appendHolidayCompletenessWarnings,
  yearsSpanned,
  type HolidayCompletenessWarning,
} from './holidays';
import { isoWeekday } from './attendance';
import { rotationLookupTx } from '../packs/attendance/service';
import { arrangementsForEmploymentTx, pickArrangementOn } from './shift-arrangement-resolve';
import type { WeekDayKind } from './week-pattern';
import { packFor } from '../localization/registry';
import { ORG_ASSIGNMENT_CRITERIA } from './leave-org-criteria';
// 6e9a126e RELEASE TWO — the entitlement TEMPLATE layer. No import cycle: core/entitlement-template.ts
// imports only db/, ./leave-compute and ./org-criteria, and never this module.
import {
  buildTemplateEntitlementResolver,
  earliestTemplateYear,
  leaveTypeIdsWithTemplatesAt,
  templateStartsWithinWindow,
  type KeptTableBand,
  type ResolverBenefitDates,
} from './entitlement-template';
import {
  applyLeaveTypeRules,
  applyMaxBalance,
  applyRounding,
  bandFor,
  bandCarryExpiry,
  bandCarryMax,
  bandMaxBalance,
  carryAllowanceFrom,
  carryConfigured,
  carryEnabled,
  resolveCarryAllowance,
  // 6e9a126e — THE SINGLE COMPOSITION HOOK. Every granting engine and the projection kernel in this file
  // resolve an employee's entitlement through this one function; nothing here composes layers by hand.
  // Release three left it with ONE layer (the entitlement template's band) — see composeEntitlement.
  composeEntitlement,
  policyFromTemplateBand,
  policyForDatedReader,
  // 6e9a126e — "nothing configured is not zero days". Read inside composeEntitlement.
  noEntitlementOpinion,
  hasAnyLeaveTypeRule,
  isEngineRoundingMethod,
  // 8fec719e — the custom rounding table: the two choosable methods, the shared validator and the
  // evaluator. Re-exported below so server callers/tests keep importing them from '@/core/leave'.
  isUserRoundingMethod,
  applyRoundingBands,
  checkRoundingBands,
  isWellFormedRoundingBands,
  roundingBandErrors,
  USER_ROUNDING_METHODS,
  LEGACY_ROUNDING_METHODS,
  type RoundingBand,
  type RoundingBandProblem,
  type UserRoundingMethod,
  isValidMonthDay,
  isWellFormedBands,
  // 6e9a126e — the band ceiling and the shared write-time band validator, so core/admin.ts and
  // core/entitlement-template.ts hold ONE definition between them instead of a literal each.
  MAX_SERVICE_BANDS,
  validateServiceBands,
  lastRealDayOfMonth,
  parseCarryExpiry,
  DEFAULT_ROUNDING_THRESHOLD,
  ENGINE_ROUNDING_METHODS,
  resolveRoundingThreshold,
  roundingThresholdRanges,
  type AccrualConfig,
  type EngineRoundingMethod,
  type CarryExpiry,
  type LeaveRoundingMethod,
  type LeaveTypeRules,
  type ResolvedPolicy,
  type ServiceBand,
  // 2e1666ba Part 3 — the Event / Lifetime Quota kernel (migration 9600). Re-exported below.
  EVENT_CYCLE_OVERRIDE,
  EVENT_QUOTA_REASON,
  eventQuotaConfig,
  eventQuotaStatus,
  eventQuotaRefusal,
  type EventQuotaConfig,
  type EventQuotaLimit,
  type EventQuotaStatus,
  type EventQuotaUse,
} from './leave-compute';
import { planEmergencyPaidParts } from './leave-emergency-split';
export { resolveEmergencyIllnessCascade } from './leave-emergency-split';
import { carryPolicyForOpening, carryPolicyInForceOnOpening } from './leave-table-carry';
// Override Leave Application (56910869) — the rule vocabulary. Pure (no db), so the engine, the write
// validator and the admin panel all read ONE definition of what a rule is and when it engages.
import {
  leaveOverrideConsentToken,
  leaveOverrideNeedsConsent,
  normalizeLeaveOverrideRules,
  noticeConversionRule,
  parseLeaveOverrideConsent,
  resolveLeaveOverrideRule,
  type LeaveOverrideAction,
  type LeaveOverrideRule,
  type LeaveOverrideTrigger,
} from './leave-override';
export {
  leaveOverrideConsentToken,
  leaveOverrideNeedsConsent,
  normalizeLeaveOverrideRules,
  parseLeaveOverrideConsent,
  resolveLeaveOverrideRule,
  type LeaveOverrideAction,
  type LeaveOverrideRule,
  type LeaveOverrideTrigger,
} from './leave-override';
// Re-export the pure module's surface so every existing caller/test keeps importing these from '@/core/leave'.
export {
  applyLeaveTypeRules,
  applyMaxBalance,
  applyRounding,
  bandFor,
  bandCarryExpiry,
  bandCarryMax,
  bandMaxBalance,
  carryEnabled,
  // 6e9a126e — the single composition hook and the template band's carrier, re-exported like the rest of
  // the pure module so tests and server callers can pin them from '@/core/leave'.
  composeEntitlement,
  policyFromTemplateBand,
  policyForDatedReader,
  // 6e9a126e — re-exported like the rest of the pure module so tests and server callers can pin the
  // guard's predicate directly from '@/core/leave'.
  noEntitlementOpinion,
  hasAnyLeaveTypeRule,
  isEngineRoundingMethod,
  // 8fec719e — the custom rounding table surface, re-exported like the rest of the pure module.
  isUserRoundingMethod,
  applyRoundingBands,
  checkRoundingBands,
  isWellFormedRoundingBands,
  roundingBandErrors,
  USER_ROUNDING_METHODS,
  LEGACY_ROUNDING_METHODS,
  type RoundingBand,
  type RoundingBandProblem,
  type UserRoundingMethod,
  isValidMonthDay,
  isWellFormedBands,
  // 6e9a126e — the band ceiling and the shared write-time band validator, so core/admin.ts and
  // core/entitlement-template.ts hold ONE definition between them instead of a literal each.
  MAX_SERVICE_BANDS,
  validateServiceBands,
  lastRealDayOfMonth,
  parseCarryExpiry,
  DEFAULT_ROUNDING_THRESHOLD,
  ENGINE_ROUNDING_METHODS,
  resolveRoundingThreshold,
  roundingThresholdRanges,
  type AccrualConfig,
  type EngineRoundingMethod,
  type CarryExpiry,
  type LeaveRoundingMethod,
  type LeaveTypeRules,
  type ResolvedPolicy,
  type ServiceBand,
  EVENT_CYCLE_OVERRIDE,
  EVENT_QUOTA_REASON,
  eventQuotaConfig,
  eventQuotaStatus,
  eventQuotaRefusal,
  type EventQuotaConfig,
  type EventQuotaLimit,
  type EventQuotaStatus,
  type EventQuotaUse,
};
import {
  assignment,
  attendancePolicy,
  attendanceRotation,
  businessUnit,
  company,
  department,
  employment,
  // feedback cf9dcb98 — read ONLY on the empty-preview path, to answer "when does this type's entitlement
  // table actually start" with the date rather than with silence. Never on a path that produces figures.
  entitlementTemplate,
  gradeGroupMember,
  jobGrade,
  leaveApprovalPolicy,
  leaveApprovalStep,
  leaveApprovalTemplate,
  leaveCancellationRequest,
  // r301 (83511d3b, migration 0471) — a cancellation's copy of the original request's approval chain.
  leaveCancellationStep,
  leaveEncashmentSnapshot,
  leaveEntitlementRecalcAudit,
  leaveLedger,
  leaveRequest,
  leaveRequestAttachment,
  leaveRequestDate,
  leaveType,
  // 5206539f — the (key, role) override rows behind `leave.apply_on_behalf`. Its table name says "payroll"
  // for historical reasons only; see the note in lib/payroll-permissions.ts.
  payrollPermissionGrant,
  person,
  rosterAssignment,
  shift,
  leaveSharedGroup,
  leaveSharedGroupMember,
} from '../db/schema';
import { holidayCalendarPeriodsByEmploymentTx, holidayCalendarWindows } from './holiday-calendar-read';
import { companySegmentsForPeriod } from './employment-company';
import { applyLeavePayrollEffectsTx, lockPayrollForLeaveChangeTx, markPayrollAfterLeaveApprovalTx, payrollEmploymentEnd, LeavePayrollClosedError } from '../packs/payroll/service';
import {uuidArrayParam} from '../db/sql-arrays';

/** ADR-0069: the set of "employmentId|leaveTypeId" keys with an ACTIVE frozen encashment snapshot, for the
 *  year-boundary sweeps (openLeaveYear, accrueEarnedLeave, expireCarriedLeave) to skip — the ad-hoc/festive
 *  grant was a fourth until 38f1fd40 retired it; any future grant path must join this skip list —
 *  the DB trigger would reject the write anyway; skipping here avoids aborting the whole batch on one
 *  frozen employee. Read-only, no events.append (CLAUDE.md skip rule). */
/** 491c499f — the same set, exported for core/leave-adjustment.ts. Re-implementing it there would give the
 *  bulk-adjustment writer a second opinion about which balances are frozen, and two opinions about an
 *  ADR-0069 freeze is how a paid-out figure gets written through. One definition, two callers. */
export async function frozenAdjustmentKeys(tx: Tx, empIds: string[], typeIds: string[]): Promise<Set<string>> {
  return frozenSnapshotKeySet(tx, empIds, typeIds);
}

async function frozenSnapshotKeySet(tx: Tx, empIds: string[], typeIds: string[]): Promise<Set<string>> {
  if (empIds.length === 0 || typeIds.length === 0) return new Set();
  const rows = await tx
    .select({ employmentId: leaveEncashmentSnapshot.employmentId, leaveTypeId: leaveEncashmentSnapshot.leaveTypeId })
    .from(leaveEncashmentSnapshot)
    .where(
      and(
        inArray(leaveEncashmentSnapshot.employmentId, empIds),
        inArray(leaveEncashmentSnapshot.leaveTypeId, typeIds),
        eq(leaveEncashmentSnapshot.status, 'frozen'),
      ),
    );
  return new Set(rows.map((r) => `${r.employmentId}|${r.leaveTypeId}`));
}

/** The engine default working-day roster (ISO weekday 1=Mon … 7=Sun) — Mon–Fri. Mirrors core/attendance.ts
 *  DEFAULTS.workingDays so leave classifies rest days the same way attendance does (audit H#3). */
const DEFAULT_WORKING_DAYS_ISO = [1, 2, 3, 4, 5];

export class InsufficientLeaveBalanceError extends Error {
  constructor() {
    super('Leave rejected: insufficient balance');
    this.name = 'InsufficientLeaveBalanceError';
  }
}

// Configurable Negative Leave Balance Validation (0ef0defd): the SUBMIT/EDIT-time balance guard — thrown by
// requestLeave + editLeaveRequest when the leave type has allow_negative_balance=false and the requested days
// exceed the employee's available balance (ledger sum MINUS other pending requests of the same type). Distinct
// from InsufficientLeaveBalanceError (the pre-existing APPROVAL-time guard) so the two surfaces localize to
// their own messages; this one maps to the reporter's requested wording (leave.errors.insufficientBalance).
export class InsufficientLeaveBalanceOnSubmitError extends Error {
  constructor() {
    super('Insufficient leave balance for this application');
    this.name = 'InsufficientLeaveBalanceOnSubmitError';
  }
}

/** 2e1666ba Part 3 — an application for an Event / Lifetime Quota type must name the event it is for. */
export class EventDateRequiredError extends Error {
  readonly leaveTypeName: string;
  constructor(leaveTypeName: string) {
    super(`${leaveTypeName} is given per event: enter the date of the event this leave is for.`);
    this.name = 'EventDateRequiredError';
    this.leaveTypeName = leaveTypeName;
  }
}

/** 2e1666ba Part 3 — the Event / Lifetime Quota refuses this application. `limit` names the rule, so the employee
 *  is told whether this event's days are spent, the number of events is reached, or the days over their service. */
export class EventLeaveQuotaExceededError extends Error {
  readonly leaveTypeName: string;
  readonly limit: EventQuotaLimit;
  readonly status: EventQuotaStatus;
  readonly requestedDays: number;
  constructor(p: { leaveTypeName: string; limit: EventQuotaLimit; status: EventQuotaStatus; requestedDays: number }) {
    super(`${p.leaveTypeName}: this application of ${p.requestedDays} day(s) is more than the ${p.status.available} day(s) the quota still allows (${p.limit}).`);
    this.name = 'EventLeaveQuotaExceededError';
    this.leaveTypeName = p.leaveTypeName;
    this.limit = p.limit;
    this.status = p.status;
    this.requestedDays = p.requestedDays;
  }
}

/**
 * 6aee1d91 — WHY IS THIS BALANCE ZERO? Asked ONLY after the refusal above has already been thrown.
 *
 * A bare "Insufficient leave balance" collapses three situations an employee cannot tell apart, and only
 * one of them is theirs to fix by applying for fewer days:
 *   - `covered`   — a benefit scheme (or a sole table) reaches them and the days are genuinely spent;
 *   - `no_scheme` — the leave type HAS entitlement tables and NO benefit scheme in force covers this
 *                   employee, so nothing was ever granted (r209's "second zero");
 *   - `no_table`  — the leave type has no entitlement table at all, so there was never a number to grant.
 *
 * 76ffdcf2 adds the fourth, and it is NOT a fourth refusal reason — it is the state that USED to be
 * `no_scheme` and is now a normal, covered employee:
 *   - `covered_by_default` — no benefit scheme reaches them, and the leave type's DEFAULT entitlement
 *                   table does. Days WERE granted from a table a human named, so the remedy is the same
 *                   as `covered` (the days are spent) and the refusal sentence is the plain one. It is
 *                   reported separately only so a screen can say WHICH table answered.
 *
 * This is a READ AFTER THE DECISION, not part of it: the refusal in `requestLeave` / `editLeaveRequest`
 * is unchanged, and this function cannot make an application succeed or fail. It asks the ONE batched
 * matcher the engines use (`buildTemplateEntitlementResolver`) for the pair and reads `hasTemplatesFor`
 * and `winnerFor` — the same two facts core/read.ts separates the two zeroes with. No second matcher
 * (core/entitlement-template.ts header).
 *
 * Measured on the RESOLVED BALANCE SOURCE (cdf9ca48), for the same reason `availableLeaveBalance` is: a
 * type that spends another type's balance was refused over THAT balance, and telling the employee their
 * own type "has no entitlement table" would send HR to create one nobody would ever spend.
 */
export type EntitlementCoverage = 'covered' | 'covered_by_default' | 'no_scheme' | 'no_table';

export async function entitlementCoverageFor(
  ctx: SessionContext,
  p: { employmentId: string; leaveTypeId: string; asOf: string },
): Promise<EntitlementCoverage> {
  return withTenant(ctx, async (tx) => {
    const sourceTypeId = await resolveBalanceSourceTypeId(tx, p.leaveTypeId);
    const resolver = await buildTemplateEntitlementResolver(tx, {
      employmentIds: [p.employmentId],
      leaveTypeIds: [sourceTypeId],
      asOf: p.asOf,
    });
    if (!resolver.hasTemplatesFor(sourceTypeId)) return 'no_table';
    const won = resolver.winnerFor(p.employmentId, sourceTypeId);
    if (!won) return 'no_scheme';
    // 76ffdcf2 — a default-table answer IS coverage. Reported under its own name so the profile card can
    // say which table answered; every refusal path treats it exactly as `covered`.
    return won.viaDefaultTemplate ? 'covered_by_default' : 'covered';
  });
}

/**
 * Maximum Negative Balance (feedback bc512dc3, migration 0352) — the type permits a negative balance, but
 * this application would take the employee past the configured floor.
 *
 * DISTINCT FROM InsufficientLeaveBalanceOnSubmitError, which means "you may not go negative at all". These
 * are different refusals with different remedies: one says the answer is never yes, the other says the
 * answer is yes for a smaller number of days. Collapsing them into one error is how an employee ends up
 * asking HR what the number is.
 *
 * CARRIES THE FIGURES, and that is the requirement rather than a nicety — the reporter's plan says the
 * message must state the limit and how far past it the request goes. A bare "insufficient balance" is
 * exactly what sends someone to HR.
 */
export class NegativeLeaveBalanceLimitExceededError extends Error {
  readonly leaveTypeName: string;
  /** The configured floor as a POSITIVE magnitude — 2.5 means the balance may not pass -2.5. */
  readonly maxNegativeBalance: number;
  /** Balance available before this application. May itself already be negative. */
  readonly availableDays: number;
  readonly requestedDays: number;
  /** Where the balance would land: availableDays - requestedDays, always negative when this throws. */
  readonly resultingBalance: number;
  /** How far past the floor, positive. resultingBalance = -(maxNegativeBalance + overshootDays). */
  readonly overshootDays: number;
  constructor(p: {
    leaveTypeName: string;
    maxNegativeBalance: number;
    availableDays: number;
    requestedDays: number;
  }) {
    const resultingBalance = Math.round((p.availableDays - p.requestedDays) * 100) / 100;
    const overshootDays = Math.round((-resultingBalance - p.maxNegativeBalance) * 100) / 100;
    super(
      `Leave type "${p.leaveTypeName}" may not go further negative than ${p.maxNegativeBalance} days; ` +
        `this application would leave a balance of ${resultingBalance}, ${overshootDays} past the limit`,
    );
    this.name = 'NegativeLeaveBalanceLimitExceededError';
    this.leaveTypeName = p.leaveTypeName;
    this.maxNegativeBalance = p.maxNegativeBalance;
    this.availableDays = p.availableDays;
    this.requestedDays = p.requestedDays;
    this.resultingBalance = resultingBalance;
    this.overshootDays = overshootDays;
  }
}

// Combined Leave Type Limit (R44 4c48fd1f, Stage 2): the requested leave type belongs to a benefit-scheme
// combined-limit pool (e.g. "Compassionate + Marriage + Paternity = 5 days/year") and this application would
// push the employee's per-cycle usage ACROSS ALL pooled types over the shared total. Carries the pool name +
// total for a readable, re-localizable error. Fires for admins too — it's a data cap, like the balance gate.
export class CombinedLeaveLimitExceededError extends Error {
  readonly poolName: string;
  readonly totalLimitDays: number;
  constructor(poolName: string, totalLimitDays: number) {
    super(`Combined leave limit "${poolName}" (${totalLimitDays} days) would be exceeded`);
    this.name = 'CombinedLeaveLimitExceededError';
    this.poolName = poolName;
    this.totalLimitDays = totalLimitDays;
  }
}

// Shared Leave Group per-application cap (r82a 1ef1cf95, migration 0327): the requested leave type belongs
// to a group that sets max_days_per_application, and THIS ONE APPLICATION spans more days than the group
// allows — "no single application may exceed 3 days, whichever of the seven types is chosen".
//
// A DIFFERENT REFUSAL FROM CombinedLeaveLimitExceededError, deliberately so. That one means "the year's
// shared pool is spent"; this one means "this application is too long", and it fires even with the whole
// pool untouched. An employee told the wrong one would change the wrong thing about their application — so
// the two carry their own names, their own payloads and their own localized messages, and the group cap is
// checked FIRST (it is a property of the application alone, independent of any history).
//
// The request is REFUSED, never silently shortened: truncating somebody's leave to fit a cap would approve
// dates they did not ask for and leave the rest unrequested.
export class CombinedLeaveApplicationTooLongError extends Error {
  readonly poolName: string;
  readonly maxDaysPerApplication: number;
  /** The span the refused application actually covered, in the units applicationSpanDays() measures. */
  readonly requestedSpanDays: number;
  constructor(poolName: string, maxDaysPerApplication: number, requestedSpanDays: number) {
    super(
      `Shared leave group "${poolName}" allows at most ${maxDaysPerApplication} days per application; this one covers ${requestedSpanDays}`,
    );
    this.name = 'CombinedLeaveApplicationTooLongError';
    this.poolName = poolName;
    this.maxDaysPerApplication = maxDaysPerApplication;
    this.requestedSpanDays = requestedSpanDays;
  }
}

/** Maximum Consecutive Leave (c6ffa725 rev 2, migration 0343) — the UNIT a per-application cap is read in.
 *
 *  'calendar_days' counts every day the application SPANS (weekends and public holidays included);
 *  'working_days' counts only the days it actually CHARGES as leave. A Friday→Monday application is 4 of
 *  the first and 2 of the second. Stored as TEXT + CHECK rather than a pgEnum (the 0338 lesson) and given
 *  its reading in exactly one function, applicationSpanDays(). */
export type ConsecutiveLeaveUnit = 'calendar_days' | 'working_days';

/** One candidate per-application length limit, already measured against the application in its own unit.
 *  The input shape of bindingApplicationLengthLimit — see that function for the composition rule. */
export type ApplicationLengthLimit = {
  /** Which configuration the limit came from — the narrower scope wins a tie. */
  scope: 'leave_type' | 'shared_group';
  /** The leave type's name, or the shared group's — whatever the refusal must NAME. */
  name: string;
  cap: number;
  unit: ConsecutiveLeaveUnit;
  /** The application measured in `unit` (applicationSpanDays). */
  measured: number;
};

// Maximum Consecutive Leave (feedback c6ffa725 revision 2, migration 0343): this LEAVE TYPE sets a maximum
// length for a single application — the reporter's "how much in one go", as against
// max_days_per_leave_year's "how much in a year" — and this application is longer than it allows.
//
// A FOURTH, DISTINCT REFUSAL, and specifically NOT CombinedLeaveApplicationTooLongError. That one names a
// SHARED LEAVE GROUP and the administrator fixes it on the group; this one names a LEAVE TYPE and is fixed
// on the type. They can both be configured at once — see bindingApplicationLengthLimit, which decides which
// one binds — so an employee handed the wrong one would go and change a rule that was not refusing them.
// Asserted by class AND payload, and `not.toBeInstanceOf` its neighbours, per this area's convention: a
// bare rejects.toThrow() passes on any throw and this repo has been bitten by that.
//
// It carries the UNIT because the number alone is ambiguous: "at most 3 days, this one covers 4" reads as a
// mistake to an employee who counted 2 working days. The localized message says which reading was used.
//
// The request is REFUSED, never silently shortened — the same rule both caps beside it follow. Clipping an
// application to fit would approve dates the employee did not ask for and leave the rest unrequested.
export class LeaveTypeApplicationTooLongError extends Error {
  readonly leaveTypeName: string;
  readonly maxConsecutiveDays: number;
  readonly unit: ConsecutiveLeaveUnit;
  /** The refused application measured in `unit` — the figure the employee must bring under the cap. */
  readonly requestedSpanDays: number;
  constructor(p: {
    leaveTypeName: string;
    maxConsecutiveDays: number;
    unit: ConsecutiveLeaveUnit;
    requestedSpanDays: number;
  }) {
    super(
      `Leave type "${p.leaveTypeName}" allows at most ${p.maxConsecutiveDays} consecutive ${p.unit === 'working_days' ? 'working' : 'calendar'} days per application; this one covers ${p.requestedSpanDays}`,
    );
    this.name = 'LeaveTypeApplicationTooLongError';
    this.leaveTypeName = p.leaveTypeName;
    this.maxConsecutiveDays = p.maxConsecutiveDays;
    this.unit = p.unit;
    this.requestedSpanDays = p.requestedSpanDays;
  }
}

// Minimum days per application (0a9934e0 stage 1, migration 10170): the application counts fewer days than this leave
// TYPE's minimum. The counterpart of LeaveTypeApplicationTooLongError, measured on the days the application CHARGES
// (after the type's counting rule). Carries STRUCTURED fields so the action layer re-localizes it, and HR's own wording
// (customMessages.minDaysPerApplication) verbatim when one is set. Emergency Leave is exempt, like backdating.
export class LeaveMinDaysPerApplicationError extends Error {
  readonly leaveTypeName: string;
  readonly minDays: number;
  readonly requestedDays: number;
  readonly customMessage?: string;
  constructor(p: { leaveTypeName: string; minDays: number; requestedDays: number; customMessage?: string }) {
    super(
      p.customMessage ??
        `Leave type "${p.leaveTypeName}" needs at least ${p.minDays} day(s) per application; this one counts ${p.requestedDays}`,
    );
    this.name = 'LeaveMinDaysPerApplicationError';
    this.leaveTypeName = p.leaveTypeName;
    this.minDays = p.minDays;
    this.requestedDays = p.requestedDays;
    this.customMessage = p.customMessage;
  }
}

/** 0a9934e0 stage 1 — the pure minimum check shared by submission and edit. NULL ⇒ no minimum; Emergency Leave is
 *  exempt. Throws LeaveMinDaysPerApplicationError when the application falls short (lib/leave-durations.ts
 *  `meetsLeaveMinimum`: 54667f1a, a full day on a half-day shift counts as 1 day against a minimum of 1 or less). */
export function assertMinDaysPerApplication(
  lt: LeaveDurationSource & {
    name: string;
    role?: string | null;
    code?: string | null;
    customMessages?: Record<string, string> | null;
  },
  application: { days: number; duration: LeaveDurationType },
): void {
  if (leaveTypeIs(lt, 'emergency') || meetsLeaveMinimum(lt, application)) return;
  throw new LeaveMinDaysPerApplicationError({
    leaveTypeName: lt.name,
    minDays: leaveMinimumOf(lt.minDaysPerApplication)!,
    requestedDays: application.days,
    customMessage: lt.customMessages?.minDaysPerApplication || undefined,
  });
}

// Application Limits (feedback c6ffa725, migration 0335): this leave TYPE sets a maximum number of days an
// employee may apply for within one leave year, and this application would push them past it.
//
// A THIRD, DISTINCT REFUSAL — deliberately not merged into either combined-pool error above. Those two are
// properties of a SHARED POOL configured on a benefit scheme and they name the pool; this one is a property
// of ONE leave type and names the type. An employee told "the shared pool is spent" when what is actually
// full is Unpaid Leave's own annual ceiling would go and look at the wrong configuration. The three carry
// their own names, their own payloads and their own localized messages
// (test/leave-application-limit.test.ts asserts each by class AND payload, and `not.toBeInstanceOf` its
// neighbours — a bare rejects.toThrow() passes on any throw, and this repo has been bitten by that twice).
//
// The reason it exists at all is that entitlement and application eligibility were tightly coupled: every
// cap on how much leave may be taken worked by checking a BALANCE, and the reporter's cases (Unpaid Leave,
// Prolonged Illness Leave) have no balance by design. Their Leave Summary must keep reading 0 available.
//
// The request is REFUSED, never silently shortened — the same rule the shared-group cap follows. Clipping an
// application to the remaining allowance would approve dates the employee did not ask for.
export class LeaveYearApplicationLimitExceededError extends Error {
  readonly leaveTypeName: string;
  readonly maxDaysPerLeaveYear: number;
  /** Days of this type already applied for (pending + approved) inside the same leave year. */
  readonly usedDays: number;
  /** Days this application would add. */
  readonly requestedDays: number;
  /** The leave-year window the usage was measured over, ISO yyyy-mm-dd, inclusive of both ends. Carried so
   *  an operator reading the error can tell WHICH year filled up — an anniversary-cycle type's year is not
   *  the calendar year, and "you have used 14 of 14 days" is unanswerable without it. */
  readonly yearStart: string;
  readonly yearEnd: string;
  /** ad9cb5c5 — WHICH period filled up. Carried because the refusal is otherwise ambiguous the moment more
   *  than one period is configurable: "you have used 1 of 1" reads identically for a once-per-employment
   *  limit and a once-per-year one, and only one of those is worth waiting until January for. Absent ⇒
   *  'leave_year', so an error constructed by older code still describes itself correctly. */
  readonly period: ApplicationLimitPeriod;
  constructor(p: {
    leaveTypeName: string;
    maxDaysPerLeaveYear: number;
    usedDays: number;
    requestedDays: number;
    yearStart: string;
    yearEnd: string;
    period?: ApplicationLimitPeriod;
  }) {
    const period = p.period ?? 'leave_year';
    const window =
      period === 'employment'
        ? 'per employment'
        : period === 'calendar_year'
          ? 'per calendar year'
          : 'per leave year';
    super(
      `Leave type "${p.leaveTypeName}" allows at most ${p.maxDaysPerLeaveYear} days ${window} (${p.yearStart}..${p.yearEnd}); ${p.usedDays} already applied for and this application adds ${p.requestedDays}`,
    );
    this.name = 'LeaveYearApplicationLimitExceededError';
    this.leaveTypeName = p.leaveTypeName;
    this.maxDaysPerLeaveYear = p.maxDaysPerLeaveYear;
    this.usedDays = p.usedDays;
    this.requestedDays = p.requestedDays;
    this.yearStart = p.yearStart;
    this.yearEnd = p.yearEnd;
    this.period = period;
  }
}

// Leave Year Configuration (9aa894a4, re-based by 4b0e76ae): a non-HR employee tried to apply for a leave
// year strictly later than the tenant-local current year. The reason used to be a lookup — no managed
// leave_year_config row for that year, a status other than 'open', or a date before its
// employeeApplicationStartDate — and is now the flat standing rule that replaced it. The ERROR, its `year`,
// its localiser and its message key are all unchanged, because the refusal HR's employees see is unchanged.
// Carries `year` so the action layer can re-localize via getTranslations('leave.errors') before redirecting
// with ?error=. HR admins (isAdmin) bypass this in requestLeave (the override path, stamped for audit), so
// it only throws for ordinary employees. Models InsufficientLeaveBalanceError (a plain typed rejection).
export class LeaveYearNotOpenError extends Error {
  readonly year: number;
  constructor(year: number) {
    super(`Leave year ${year} is not yet open for applications.`);
    this.name = 'LeaveYearNotOpenError';
    this.year = year;
  }
}

// ── Partial Leave Approval (0131) ────────────────────────────────────────────────────────────────────
// A manager may approve some dates and reject others within one multi-day request (the request is split at
// submission into per-working-date children sharing a parent_group_id — see the per_date_approval gate in
// requestLeave). Rejecting ANY date requires a reason, so the employee knows WHY that date was declined. This
// applies uniformly to the existing decideLeave path (single-day, half, hourly, and per-date child), so a
// blank reject reason is refused BEFORE any write — nothing is persisted.
export class MissingRejectReasonError extends Error {
  constructor() {
    super('A reason is required to reject a leave request');
    this.name = 'MissingRejectReasonError';
  }
}

/**
 * 5206539f — the caller tried to submit leave for SOMEBODY ELSE without holding `leave.apply_on_behalf`.
 *
 * TYPED, for the same reason LeaveCancellationNotAllowedError is: a refusal has to reach the employee in
 * their own language. The message below is the English fallback an unlocalized logger sees; the screen maps
 * the error NAME to leave.errors.applyOnBehalfNotAllowed (app/leave/actions.ts) rather than painting this
 * sentence onto the page.
 */
export class LeaveOnBehalfNotAllowedError extends Error {
  constructor() {
    super('You do not have permission to apply for leave on behalf of another employee.');
    this.name = 'LeaveOnBehalfNotAllowedError';
  }
}

// ── Partial Leave Cancellation (ADR-0065) ────────────────────────────────────────────────────────────
// After a leave is approved, the employee can give back a SUBSET of the approved dates. The gates below are
// hard service-layer rejections (typed so the UI can localize and so the affordance can be hidden, not just
// throw). None of these persist anything — they run BEFORE any write.
/**
 * r301 (board 83511d3b) — WHY a cancellation was refused, carried on the refusal so the screen can say
 * exactly that instead of one sentence for every case (app/me/actions.ts localizeLeaveError maps each to its
 * own message). The English `reason` is unchanged and still what the error's `message` says; the code is
 * additive. A refusal raised without one falls back to the generic sentence, as every refusal did before.
 */
export type LeaveCancellationRefusal =
  /** The caller is not the employee whose leave it is. */
  | 'not_yours'
  /** The leave is not (or no longer) approved. */
  | 'not_approved'
  /** Half-day or hourly leave — only full-day leave is given back date by date. */
  | 'not_full_day'
  /** An Emergency Leave or per-date-approval child row. */
  | 'grouped'
  /** r301 — the leave type does not allow employees to cancel approved leave. */
  | 'type_off'
  /** A leave with unpaid days (Allow Unpaid Leave, a7fab30b) — its split cannot be given back safely. */
  | 'unpaid_days'
  /** Another cancellation of the same date(s) is already waiting for a decision. */
  | 'already_pending'
  /** Decision time: the leave changed while the cancellation waited. */
  | 'no_longer_cancellable'
  /** adminCancelLeave: the caller is not an HR administrator. */
  | 'admin_only'
  /** adminCancelLeave: an HR administrator's own leave goes through the employee flow. */
  | 'admin_own_leave'
  /** adminCancelLeave / cancelOwnLeave: the leave is already rejected or cancelled. */
  | 'already_final'
  /** cancelOwnLeave: an approved leave is withdrawn through "Cancel dates", not the pending withdraw. */
  | 'already_approved';

export class LeaveCancellationNotAllowedError extends Error {
  readonly refusal?: LeaveCancellationRefusal;
  /** The leave type's display name (and its per-locale names), for the refusals whose message names it. */
  readonly leaveTypeName?: string;
  readonly leaveTypeI18n?: Record<string, { name: string }> | null;
  constructor(
    reason?: string,
    refusal?: LeaveCancellationRefusal,
    leaveTypeName?: string,
    leaveTypeI18n?: Record<string, { name: string }> | null,
  ) {
    super(reason ? `Leave date(s) cannot be cancelled: ${reason}` : 'Leave date(s) cannot be cancelled.');
    this.name = 'LeaveCancellationNotAllowedError';
    this.refusal = refusal;
    this.leaveTypeName = leaveTypeName;
    this.leaveTypeI18n = leaveTypeI18n;
  }
}
/**
 * r301 (board 83511d3b) — a leave DATE is closer than the leave type's notice period. Counted per date, in
 * calendar days from the tenant-local today (cancelDateRefusal), so a started leave's later dates can still be
 * given back when each is far enough away. A date on or before today is LeaveCancellationTooLateError instead.
 */
export class LeaveCancellationTooCloseError extends Error {
  readonly date: string;
  readonly noticeDays: number;
  readonly leaveTypeName: string;
  readonly leaveTypeI18n: Record<string, { name: string }> | null;
  constructor(
    date: string,
    noticeDays: number,
    leaveTypeName: string,
    leaveTypeI18n: Record<string, { name: string }> | null = null,
  ) {
    super(
      `Leave on ${date} is too close to cancel: ${leaveTypeName} can be cancelled up to ${noticeDays} day(s) before each leave day.`,
    );
    this.name = 'LeaveCancellationTooCloseError';
    this.date = date;
    this.noticeDays = noticeDays;
    this.leaveTypeName = leaveTypeName;
    this.leaveTypeI18n = leaveTypeI18n;
  }
}
/**
 * 3fb1a611 (r299) — a Replacement Leave cannot be cancelled because a credit it used can no longer take the
 * day back (expired, paid out, reversed). A `LeaveCancellationNotAllowedError`, so every existing handler still
 * treats it as a refusal; it carries the blocking credits so the screen can NAME them in the reader's language
 * instead of the generic "can't be cancelled" (app/me/actions.ts localizeLeaveError). The plan's promise is that
 * the screen says the credit has expired, not merely that something went wrong.
 */
export class ReplacementCreditCancellationBlockedError extends LeaveCancellationNotAllowedError {
  readonly credits: RestoreBlock[];
  constructor(reason: string, credits: RestoreBlock[]) {
    super(reason);
    this.name = 'ReplacementCreditCancellationBlockedError';
    this.credits = credits;
  }
}
/** A requested cancel date is on/before "today" (tenant working-day frame) — too late to give back. */
export class LeaveCancellationTooLateError extends Error {
  readonly date?: string;
  constructor(date?: string) {
    super(date ? `Leave for ${date} can no longer be cancelled (it has started or passed).` : 'Leave can no longer be cancelled.');
    this.name = 'LeaveCancellationTooLateError';
    this.date = date;
  }
}
/** A requested cancel date is outside the request span, or is not a working day inside it. */
export class LeaveCancellationDateInvalidError extends Error {
  readonly date?: string;
  constructor(date?: string) {
    super(date ? `${date} is not a cancellable working day in this leave.` : 'An invalid cancellation date was supplied.');
    this.name = 'LeaveCancellationDateInvalidError';
    this.date = date;
  }
}
/** A requested cancel date falls in a payroll period whose batch is already closed — the deduction was
 *  already taken and there is no reversal path, so the finalised payslip must not be retroactively altered. */
export class LeaveCancellationPeriodClosedError extends Error {
  readonly date?: string;
  constructor(date?: string) {
    super(date ? `${date} falls in a closed payroll period and can no longer be cancelled.` : 'A cancellation date falls in a closed payroll period.');
    this.name = 'LeaveCancellationPeriodClosedError';
    this.date = date;
  }
}

/** Edit-by-status self-service (item c9a19e34) — an employee tried to EDIT a leave that is not in an
 *  editable state (only a PENDING, plain single-request row is editable) or the new details fail re-validation.
 *  A distinct type from the cancellation errors so the action-layer localizer renders a clear "can't edit"
 *  message (the underlying validation errors — backdating, eligibility, etc. — keep their own typed errors). */
export class LeaveEditNotAllowedError extends Error {
  constructor(reason?: string) {
    super(reason ? `This leave cannot be edited: ${reason}` : 'This leave cannot be edited.');
    this.name = 'LeaveEditNotAllowedError';
  }
}

/**
 * c507f512 Stage 2 — why an earlier application is not resubmitted. Each one is a sentence of its own on the screen:
 *   not_available       no such application, or not one of the signed-in person's own. One answer for both, so an id
 *                       typed by hand tells nobody whether it exists;
 *   not_finished        it is pending or approved: only a rejected or a cancelled application is resubmitted;
 *   already_resubmitted it already has a resubmission (`resubmittedAs`), which is where the employee continues;
 *   partly_approved     some of its dates were approved;
 *   apply_for_leave     Emergency Leave that was split into paid and unpaid parts, a record imported from another
 *                       system, or a previous employment: a new application starts from Apply for Leave;
 *   type_unavailable    no leave type is chosen, or the chosen one is not one this person may apply for (an inactive one is
 *                       refused as in any application: LeaveTypeNotOfferedError);
 *   type_is_split       the chosen leave type (or the type a rule converts it to) is split into several applications;
 *   document_changed    the attachment to keep is no longer the one the form showed.
 */
export type LeaveResubmissionRefusal =
  | 'not_available' | 'not_finished' | 'already_resubmitted' | 'partly_approved' | 'apply_for_leave'
  | 'type_unavailable' | 'type_is_split' | 'document_changed';
export class LeaveResubmissionRefusedError extends Error {
  constructor(
    readonly refusal: LeaveResubmissionRefusal,
    /** The id of the application it was resubmitted as; one of the same person's own. */
    readonly resubmittedAs?: string,
  ) {
    super(`This leave application cannot be resubmitted: ${refusal}.`);
    this.name = 'LeaveResubmissionRefusedError';
  }
}

// ── Emergency-Leave unpaid consent (Phase-B #12, ADR-0061) ─────────────────────────────────────────
// An Emergency-Leave application whose paid balances (Annual, and Sick for illness) fall short would have
// the remainder taken as UNPAID (no-work-no-pay). That conversion is lawful only if the employee elects it,
// so requestEmergencyLeave throws this when the cascade would create an UNPAID child and unpaidConsent was
// not supplied — and persists nothing. The frontend surfaces the computed split + an acknowledgement
// checkbox so the consent is informed.
export class UnpaidConsentRequiredError extends Error {
  /** The unpaid days the employee must consent to (informational; the EL form shows the full split). */
  readonly unpaidDays?: number;
  constructor(unpaidDays?: number) {
    super(
      unpaidDays != null
        ? `This emergency leave would take ${unpaidDays} day(s) as unpaid leave. Your acknowledgement of the unpaid days is required.`
        : 'This emergency leave would take some days as unpaid leave. Your acknowledgement of the unpaid days is required.',
    );
    this.name = 'UnpaidConsentRequiredError';
    this.unpaidDays = unpaidDays;
  }
}

// ── Override Leave Application — the CONSENT GATE (feedback 56910869) ──────────────────────────────
//
// CONFIRMATION IS A SERVICE CONCERN, NOT ONLY A DIALOG. An override rule that takes part of an application
// unpaid may not be applied unless the employee has explicitly agreed to that exact change — so this is thrown
// BEFORE anything is persisted, and a client that skips the confirmation simply cannot submit it. Exactly the
// UnpaidConsentRequiredError precedent above; consent names the RULE, not a bare boolean. The other rule that
// changes an application, submitting it as Emergency Leave when the notice is too short, asks nothing since
// 559b2b0e: HR's setting decides it (submittedLeaveTypeTx).
//
// Everything the confirmation needs to be INFORMED rides on the error: which rule, the leave type, and the day
// figures. The action layer localizes it; the form shows the question and posts back the token(s).
export class LeaveOverrideConsentRequiredError extends Error {
  readonly trigger: LeaveOverrideTrigger;
  readonly action: LeaveOverrideAction;
  /** The token the client must post back to consent to THIS rule. */
  readonly consentToken: string;
  /** The type the employee applied for (the one the rule is configured on). */
  readonly fromTypeName?: string;
  /** Insufficient-balance trigger: how the application would be split. */
  readonly paidDays?: number;
  readonly unpaidDays?: number;
  constructor(
    trigger: LeaveOverrideTrigger,
    action: LeaveOverrideAction,
    detail: {
      fromTypeName?: string;
      paidDays?: number;
      unpaidDays?: number;
    } = {},
  ) {
    super(`Your balance does not cover this application; ${detail.unpaidDays ?? 0} day(s) would be taken as unpaid leave. Your confirmation is required.`);
    this.name = 'LeaveOverrideConsentRequiredError';
    this.trigger = trigger;
    this.action = action;
    this.consentToken = leaveOverrideConsentToken(trigger, action);
    this.fromTypeName = detail.fromTypeName;
    this.paidDays = detail.paidDays;
    this.unpaidDays = detail.unpaidDays;
  }
}

// Reason category for an Emergency-Leave application (Phase-B #12). 'illness' routes the cascade through the
// employee's paid SICK balance first (EA s.60F) before Annual/Unpaid; 'personal'/'other' keep Annual→Unpaid.
export type EmergencyReasonCategory = 'illness' | 'personal' | 'other';
export const EMERGENCY_REASON_CATEGORIES: readonly EmergencyReasonCategory[] = [
  'illness',
  'personal',
  'other',
] as const;
export function isEmergencyReasonCategory(v: unknown): v is EmergencyReasonCategory {
  return typeof v === 'string' && (EMERGENCY_REASON_CATEGORIES as readonly string[]).includes(v);
}

// ── Duration types (ADR-0048) ──────────────────────────────────────────────────────────────────────
// A request can be a full day, a half-day (AM or PM), or a number of hours. The deduction is full=1,
// half=0.5, hourly = round(hours / DEFAULT_STANDARD_HOURS, 2). The denominator "hours in a workday" is a
// company-wide constant (matches core/toil.ts STD_DAY_MINUTES = 480 = 8h), not a per-type column.
export type LeaveDurationType = 'full_day' | 'half_day_am' | 'half_day_pm' | 'hourly';

// ── Half day at the start and end of a multi-day leave (b19e17cd, migrations 10300 and 10410) ──────────────
// A full-day application over more than one date may carry a half day on either edge or on both: 'first' = the
// afternoon off on the first date (the employee works that morning), 'last' = the morning off on the last date
// (they come back for the afternoon), 'both' = the two together. Owner decision D1 (21 Dec 2026): the sides are
// fixed. The request stays
// duration_type 'full_day' on purpose — every reader that treats a non-full-day request as "one date" (roster,
// absence days, the payroll time-off subset, the slot clash) keeps working, and an unpaid edge half is valued at
// the day rate like the rest of the leave (owner decision D3). `days` remains the deduction source of truth.
export type LeaveHalfDayEdge = 'first' | 'last' | 'both';
/** One end of a leave whose half day falls on a date the leave type does not count. */
export type LeaveHalfDayEdgeNotWorkingDay = { date: string; edge: 'first' | 'last' };
// The two helpers below stay private to the leave owner (not facade exports, so not tool candidates).
function isLeaveHalfDayEdge(v: unknown): v is LeaveHalfDayEdge {
  return v === 'first' || v === 'last' || v === 'both';
}
/** Every date that carries a half day, start first: none, one, or both ends. `slot` is the single-date half-day
 *  duration that end stands for: the start is the afternoon off, the end the morning off. */
function leaveHalfDayEdgeDays(
  span: { startDate: string; endDate: string; halfDayEdge?: string | null },
): (LeaveHalfDayEdgeNotWorkingDay & { slot: 'half_day_pm' | 'half_day_am' })[] {
  const days: (LeaveHalfDayEdgeNotWorkingDay & { slot: 'half_day_pm' | 'half_day_am' })[] = [];
  if (span.halfDayEdge === 'first' || span.halfDayEdge === 'both') days.push({ date: span.startDate, edge: 'first', slot: 'half_day_pm' });
  if (span.halfDayEdge === 'last' || span.halfDayEdge === 'both') days.push({ date: span.endDate, edge: 'last', slot: 'half_day_am' });
  return days;
}

/** Owner decision D2 (21 Dec 2026): a half day must fall on a day this leave type counts. A holiday or rest day
 *  on a chosen end is refused, naming every such date, rather than the half day silently moving. */
export class LeaveHalfDayEdgeNotWorkingDayError extends Error {
  constructor(readonly days: readonly LeaveHalfDayEdgeNotWorkingDay[]) {
    super(days.map((d) => `The ${d.edge} day of this leave (${d.date}) is not a working day, so it cannot be a half day`).join('. '));
    this.name = 'LeaveHalfDayEdgeNotWorkingDayError';
  }
}

/**
 * Same-date slot clash (ADR-0048, extended by b19e17cd). `slot` is the part of `date` the new request takes:
 * a single-date half day or hourly request, or the edge half of a multi-day request. An existing request holds
 * a slot on `date` when it is a single-date request there (its own duration) or when `date` is one of its edge
 * dates (start → afternoon, end → morning). Complementary morning + afternoon is allowed; the same half, a full day
 * or an hourly request conflicts, and a new hourly request conflicts with any slot. A full day inside a longer
 * span holds no slot, exactly as before: range overlap is the duplicate-application policy's question.
 */
async function assertNoLeaveSlotConflictTx(tx:Tx,p:{
  employmentId:string;date:string;slot:LeaveDurationType;excludeRequestId?:string;
}){
  const existingSlot=sql`case
    when ${leaveRequest.halfDayEdge} in ('first','both') and ${leaveRequest.startDate}=${p.date} then 'half_day_pm'
    when ${leaveRequest.halfDayEdge} in ('last','both') and ${leaveRequest.endDate}=${p.date} then 'half_day_am'
    when ${leaveRequest.halfDayEdge} is null and ${leaveRequest.startDate}=${p.date} and ${leaveRequest.endDate}=${p.date} then ${leaveRequest.durationType}
  end`;
  const [conflict]=await tx.select({id:leaveRequest.id}).from(leaveRequest).where(and(
    eq(leaveRequest.employmentId,p.employmentId),
    lte(leaveRequest.startDate,p.date),
    gte(leaveRequest.endDate,p.date),
    inArray(leaveRequest.status,['pending','approved']),
    p.excludeRequestId===undefined?undefined:sql`${leaveRequest.id} <> ${p.excludeRequestId}`,
    p.slot==='hourly'?sql`(${existingSlot}) is not null`:sql`(${existingSlot}) in (${p.slot},'full_day','hourly')`,
  )).limit(1);
  if(conflict)throw new Error('This date already has a conflicting leave request');
}
export const LEAVE_DURATION_TYPES: readonly LeaveDurationType[] = [
  'full_day',
  'half_day_am',
  'half_day_pm',
  'hourly',
] as const;
export const DEFAULT_STANDARD_HOURS = 8;
export function isLeaveDurationType(v: unknown): v is LeaveDurationType {
  return typeof v === 'string' && (LEAVE_DURATION_TYPES as readonly string[]).includes(v);
}

// ── Hourly-leave time window (0129) ────────────────────────────────────────────────────────────────
// For a duration_type='hourly' request the applicant picks a From/To time; the deducted `hours` is derived
// from the elapsed span, not typed by hand. Thrown when the window is malformed (missing, or to <= from).
export class HourlyLeaveTimeRangeError extends Error {
  constructor(message = 'Hourly leave requires a From time and a To time, and To must be after From') {
    super(message);
    this.name = 'HourlyLeaveTimeRangeError';
  }
}

/**
 * Elapsed hours between two HH:MM (or HH:MM:SS) times, rounded to 2 dp. Pure + DB-free + unit-testable.
 *
 * Seconds-format hazard: a Postgres `time` column reads back as 'HH:MM:SS', while an <input type="time">
 * emits 'HH:MM'. Both inputs are normalized to 'HH:MM' first (slice(0, 5)) so a stored '09:00:00' parses
 * identically to a form '09:00'. Throws HourlyLeaveTimeRangeError when either input is empty or the span is
 * <= 0. The window is ELAPSED wall time (09:00–18:00 = 9h including a lunch break), NOT a net-work figure —
 * so callers must NOT cap it at DEFAULT_STANDARD_HOURS (see the hourly branch of requestLeave).
 */
export function hoursBetween(fromTime: string, toTime: string): number {
  const toMinutes = (s: string): number => {
    const hhmm = (s ?? '').slice(0, 5);
    const [h, m] = hhmm.split(':').map((x) => Number(x));
    if (!Number.isFinite(h) || !Number.isFinite(m)) throw new HourlyLeaveTimeRangeError();
    return h * 60 + m;
  };
  if (!fromTime || !toTime) throw new HourlyLeaveTimeRangeError();
  const span = toMinutes(toTime) - toMinutes(fromTime);
  if (span <= 0) throw new HourlyLeaveTimeRangeError();
  return Math.round((span / 60) * 100) / 100;
}

/**
 * D5(c), 2026-10-28 — THE hourly deduction rule, factored out of requestLeave so previewLeaveDeduction runs the
 * same code and the preview cannot describe a different figure from the one submission deducts.
 * `hourlyLeaveWindow` resolves the hours exactly as requestLeave always did: a From/To window (both halves
 * required, derived through hoursBetween, persisted as HH:MM), else the importer/legacy raw `hours`, else
 * HourlyLeaveTimeRangeError. `hourlyLeaveDays` applies the 0129 bounds (> 0, at most 24 elapsed hours on the
 * single day) and the DEFAULT_STANDARD_HOURS denominator. No schedule is read: the window is elapsed wall time.
 */
export function hourlyLeaveWindow(p: { fromTime?: string | null; toTime?: string | null; hours?: number | null }): {
  hours: number;
  fromTime: string | null;
  toTime: string | null;
} {
  if (p.fromTime || p.toTime) {
    return { hours: hoursBetween(p.fromTime ?? '', p.toTime ?? ''), fromTime: (p.fromTime ?? '').slice(0, 5), toTime: (p.toTime ?? '').slice(0, 5) };
  }
  if (p.hours != null) return { hours: p.hours, fromTime: null, toTime: null };
  throw new HourlyLeaveTimeRangeError();
}
export function hourlyLeaveDays(hours: number | null): number {
  const h = hours ?? 0;
  // Elapsed wall time (09:00–18:00 is 9h), so never capped at DEFAULT_STANDARD_HOURS; a single day holds at most 24.
  if (!(h > 0 && h <= 24)) throw new Error('Hourly leave must be more than 0 and at most 24 hours');
  return Math.round((h / DEFAULT_STANDARD_HOURS) * 100) / 100;
}

export class LeaveDurationNotAllowedError extends Error {
  constructor() {
    super('This leave type does not allow the selected duration (full day / half day / hourly)');
    this.name = 'LeaveDurationNotAllowedError';
  }
}

// ── Eligibility (ADR-0038 2A-1, #25) ──────────────────────────────────────────────────────────────
// A lawful gate that mirrors what the Act restricts (maternity female-only EA s.37; paternity married-
// male ≥12mo EA s.60FA). It NEVER blocks a statutory entitlement — types with no restriction carry no
// eligibility, so everyone can request them.
// gender / maritalStatus accept EITHER a scalar (legacy rows written before multi-select, #badc5966) OR an
// array (multi-select: qualify if the employee matches ANY selected value). Reads normalize via asList() so
// no backfill/migration is needed — a pre-existing scalar row behaves exactly as before.
export type LeaveEligibility = {
  gender?: string | string[];
  maritalStatus?: string | string[];
  minServiceMonths?: number;
  // Min-service unit (#f88f0a63): the number in minServiceMonths is measured in this unit — 'months' (whole
  // completed months, the legacy behaviour) or 'days' (elapsed whole days). ABSENT ⇒ 'months', so every row
  // written before this field existed keeps its exact old meaning without a migration/backfill. Only carried
  // when a positive minServiceMonths survives cleaning (a lone unit is never stored).
  minServiceUnit?: 'months' | 'days';
  // Probation eligibility (d6bdbd55): whether the type is restricted by the employee's probation status.
  // 'confirmed_only' ⇒ only employees past probation may apply; 'probation_only' ⇒ only employees still on
  // probation may apply; ABSENT/undefined ⇒ no restriction. Stored in leave_type.probation_eligibility (its
  // own column, migration 0225) and merged into this object at the enforcement chokepoints so it rides the
  // same assertEligible / isLeaveEligible gate as the other rules.
  probation?: 'confirmed_only' | 'probation_only';
  // Organisation Assignment criteria (Enhance Leave Criteria Configuration): the eight catalogue-backed org
  // fields, each keyed by its `employment` column name (see ORG_ASSIGNMENT_CRITERIA in core/leave-org-criteria).
  // Each accepts a scalar (legacy shape) OR an array (multi-select, match-ANY) exactly like gender/marital, so
  // asList() normalizes both without a migration. ABSENT key ⇒ no restriction, so every existing stored row is
  // unchanged and existing saved conditions keep working.
  orgDivision?: string | string[];
  orgBranch?: string | string[];
  orgRegion?: string | string[];
  orgLine?: string | string[];
  orgSection?: string | string[];
  orgTeam?: string | string[];
  orgBase?: string | string[];
  employmentCategory?: string | string[];
};

/** The closed set of probation eligibility values (mirrors the DB CHECK on leave_type.probation_eligibility). */
export const PROBATION_ELIGIBILITY_VALUES = ['confirmed_only', 'probation_only'] as const;
export type ProbationEligibility = (typeof PROBATION_ELIGIBILITY_VALUES)[number];

/** Elapsed service in a rule's chosen unit, from an employee's hire date to `asOf`. unit==='days' counts
 *  whole elapsed days (daysBetween); anything else — including an absent unit on a legacy row — counts whole
 *  completed months (monthsBetween). Central so assertEligible + isLeaveEligible resolve service identically. */
function servedFor(unit: LeaveEligibility['minServiceUnit'], hiredOn: string, asOf: string): number {
  return unit === 'days' ? daysBetween(hiredOn, asOf) : monthsBetween(hiredOn, asOf);
}

/** Normalize a scalar-or-array eligibility field to a de-blanked list. null/undefined → []; scalar → [scalar];
 *  array → itself (blanks dropped). Used at every chokepoint so legacy scalar rows and new array rows match
 *  identically without a data migration. */
export function asList(v: string | string[] | null | undefined): string[] {
  if (v == null) return [];
  return (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== '');
}

/**
 * ⚠️ d272834b — THE ONE READING OF A CONFIGURED ELIGIBILITY LIST. `asList` plus the UNIVERSAL-LIST rule,
 * and every gate, read and write goes through here so they cannot disagree about what a saved rule means.
 *
 * THE RULE: a configured list that contains EVERY option the eligibility picker offers carries NO
 * restriction, and is normalised to the empty list — exactly as if the administrator had left the field
 * blank. There is nothing else such a list could mean: the picker is the whole of what an administrator can
 * express, so ticking all of it is ticking none of it.
 *
 * WHY IT MATTERS, WHICH IS THE PART TO READ BEFORE TOUCHING THIS. On the reporting account EIGHT of eleven
 * leave types store `["male","female"]`. Read literally that is a restriction, so:
 *   · the READ gates (`isProfileEligible(..., 'exclude')` — the balance-card tail and the apply dropdown)
 *     refused all eight to every employee whose gender is blank, which is 55 of 75 active employments. They
 *     were being denied by a rule nobody wrote.
 *   · the `unknown` policy (`UnknownAttributePolicy`) was consulted for all eight, which is what made
 *     `'exclude'` catastrophic on the grant/sweep side — the production dry run recorded in that type's
 *     header would have taken real Annual Leave off 33 people because a field was blank.
 * Normalising the list to absent means the `unknown` policy is NEVER consulted for such a field. That is
 * why this is the fix and flipping the policy is not: it removes the false restrictions instead of choosing
 * which way to be wrong about them.
 *
 * ⚠️ "EVERY OPTION THE PICKER OFFERS", NOT "EVERY VALUE OF THE VOCABULARY". `GENDERS` has THREE values
 * (`lib/person-vocabulary.ts`) — 'undisclosed' is a choosable value on an employee RECORD — but
 * `ELIGIBILITY_GENDERS` offers TWO, because no statute writes a rule for 'undisclosed'. So
 * `["male","female"]` is all-inclusive here even though it omits a vocabulary value. Production holds ZERO
 * people with gender 'undisclosed', so today this distinction changes nothing either way; it is written
 * down so the next reader does not "fix" the comparison to `GENDERS` and quietly turn all eight of those
 * types back into restrictions.
 *
 * ⚠️ NOT EVERY LIST IS ALL-INCLUSIVE, and assuming so is the other way to get this wrong. On the same
 * account `ANNUAL` lists all six marital values (no restriction), while `CGL` and `NDL` list FIVE, omitting
 * 'other' — those ARE genuine restrictions and must keep excluding an employee whose marital status is
 * 'other'.
 *
 * `pickerOptions` omitted ⇒ plain `asList`. That is the honest answer for the eight organisation-assignment
 * criteria: their options come from the `profile_option` catalogue, which an administrator can add to and
 * deactivate, so "every option offered" is not a fact this module can know. A list of every ACTIVE division
 * today is not a statement that the rule is open to a division created tomorrow.
 */
export function eligibilityRuleList(
  v: string | string[] | null | undefined,
  pickerOptions?: readonly string[],
): string[] {
  const list = asList(v);
  if (list.length === 0 || pickerOptions == null || pickerOptions.length === 0) return list;
  return pickerOptions.every((o) => list.includes(o)) ? [] : list;
}

/** The picker option sets the rule above is measured against, re-exported so a caller reading a stored
 *  eligibility rule reaches for the pair together and cannot pass the wrong list. */
export { ELIGIBILITY_GENDERS, MARITAL_STATUSES as ELIGIBILITY_MARITALS };

// ── Day Type Inclusion (feedback ef6d7146) ───────────────────────────────────────────────────────
// A per-leave-type vector of five INDEPENDENT booleans deciding whether each day type is COUNTED when
// calculating a leave's duration. It REFINES leave_type.counting: a calendar_days type already counts every
// day (the vector is moot); a working_days type today skips weekends/rest days AND public holidays, and this
// vector lets it selectively RE-INCLUDE specific day types (e.g. "skip weekends but DO count public
// holidays" — impossible before). Persisted as leave_type.day_type_inclusion JSONB.
export type DayTypeInclusion = {
  offDay: boolean;
  restDay: boolean;
  publicHoliday: boolean;
  companyHoliday: boolean;
  shutdownDay: boolean;
};
/** The closed camelCase allow-list of day-type keys (the order the admin UI renders them). */
export const DAY_TYPE_INCLUSION_KEYS = [
  'offDay',
  'restDay',
  'publicHoliday',
  'companyHoliday',
  'shutdownDay',
] as const;

/** Normalize a stored day_type_inclusion JSONB to a strict DayTypeInclusion, or `undefined` when it should
 *  be treated as INERT — i.e. take the byte-identical legacy counting path. `undefined` is returned for:
 *  a null/non-object column (every existing row), AND an all-false vector (which is exactly today's
 *  working_days behaviour, so nothing re-includes). Any non-boolean/absent key coerces to false. This is the
 *  single guard that guarantees old data + all-off config count identically to before the feature. */
export function normalizeDayTypeInclusion(v: unknown): DayTypeInclusion | undefined {
  if (v == null || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const r: DayTypeInclusion = {
    offDay: o.offDay === true,
    restDay: o.restDay === true,
    publicHoliday: o.publicHoliday === true,
    companyHoliday: o.companyHoliday === true,
    shutdownDay: o.shutdownDay === true,
  };
  if (!r.offDay && !r.restDay && !r.publicHoliday && !r.companyHoliday && !r.shutdownDay) return undefined;
  return r;
}

export class LeaveIneligibleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeaveIneligibleError';
  }
}

/** b3a88b4c — Replacement Leave that follows Replacement Credit: the company's assignment does not select the employee, and
 *  they hold no days of it. An ineligibility like any other (it extends the class), with its own sentence. */
export class ReplacementLeaveNotAssignedError extends LeaveIneligibleError {
  constructor() {
    super("The employee is not in the company's Replacement Credit assignment and holds no Replacement Leave days.");
    this.name = 'ReplacementLeaveNotAssignedError';
  }
}

/**
 * b3a88b4c — the eligibility gate of a Replacement Leave type that follows Replacement Credit, for submit and edit alike.
 * False: the type does not follow, so its own conditions decide, as always. True: it follows and the employee may use it
 * (selected by their company, or holding days, or with an application that has not ended); its own conditions are not
 * asked. Otherwise refuses. Answered as at `today`, like every menu; the balance guard still runs afterwards.
 */
async function followingReplacementLeaveAllowedTx(
  tx: Tx,
  ctx: SessionContext,
  lt: { id: string; followReplacementCredit: boolean } | undefined,
  employmentId: string,
  today: string,
): Promise<boolean> {
  if (!lt) return false;
  const audience = await replacementLeaveAudienceForTypesTx(tx, ctx, [lt], [employmentId], today);
  if (!audience) return false;
  if (!audience.has(lt.id, employmentId)) throw new ReplacementLeaveNotAssignedError();
  return true;
}

// Leave Type Employee Visibility (feedback 7b11f1c1): thrown by requestLeave when the leave type has
// employee_can_apply === false and the caller is an ordinary employee. This is the SERVER-SIDE authority for
// the "can look but can't apply" switch — defense-in-depth behind the apply-dropdown filter, so the rule
// holds even if the UI is bypassed. HR admins (isAdmin) bypass it via the existing override path (like
// backdating / min-advance), so HR can still book this leave on an employee's behalf. Carries the (localized)
// leave-type name so the action layer can re-localize via getTranslations('leave.errors') before redirecting.
// bcf3c0ce: requestLeave no longer throws it (the switch left the screen; eligibility alone decides). The class
// stays because the assistant tool contract (packs/leave/tools.ts `apply_not_allowed`) and the action-layer
// localizer still name it; removing that refusal code is a separate contract change.
export class LeaveApplyNotAllowedError extends Error {
  readonly typeName?: string;
  constructor(typeName?: string) {
    super(`Employees cannot apply for ${typeName ?? 'this leave type'}. Please contact HR.`);
    this.name = 'LeaveApplyNotAllowedError';
    this.typeName = typeName;
  }
}

// Board a32e894e revision 4 (plan point 12): the leave type is INACTIVE. The apply menus already leave it out, so this is
// the answer to a form that was open before HR switched the type off, and to a post made by hand. Thrown by requestLeave
// for everyone, HR on behalf included, and by editLeaveRequest when an application would move INTO an inactive type.
// Making a type inactive takes the exclusive leave configuration lock and an application holds the shared one, so an
// application either lands before the switch (and is still decided normally) or meets this refusal.
//
// It extends LeaveApplyNotAllowedError so that the assistant's leave.apply contract already answers it as
// `apply_not_allowed`, with no change to the contract. The localizer (app/me/actions.ts) asks for this class FIRST.
export class LeaveTypeNotOfferedError extends LeaveApplyNotAllowedError {
  constructor(typeName?: string) {
    super(typeName);
    this.message = 'This leave type is no longer offered.';
    this.name = 'LeaveTypeNotOfferedError';
  }
}

/** Whether HR has made this leave type inactive (false for one that does not exist or belongs to another tenant). The
 *  phone's submit route asks it, so an inactive type reaches requestLeave's own refusal instead of a bad request. */
export function isLeaveTypeInactive(ctx: SessionContext, leaveTypeId: string): Promise<boolean> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.select({ archivedAt: leaveType.archivedAt }).from(leaveType).where(eq(leaveType.id, leaveTypeId)).limit(1);
    return row?.archivedAt != null;
  });
}

// Leave Type Employee Visibility (feedback 7b11f1c1): the closed set of leave-type codes that carry a
// Malaysian statutory entitlement an employee must always be able to exercise — Annual & Sick (EA 1955
// s.60E / s.60F), Hospitalization (s.60F), Maternity (s.37), Paternity (s.60FA). updateLeaveType refuses to
// set employee_can_apply=false on any of these so a well-meant configuration can never deny a lawful
// entitlement. visible_to_employee=false is NOT blocked on these (HR can still grant the leave directly), but
// closing off the ability to APPLY would breach the statutory right.
export const STATUTORY_APPLY_CODES = ['ANNUAL', 'SICK', 'HOSPITALIZATION', 'MATERNITY', 'PATERNITY'] as const;

// ── Mandatory documents (ADR-0038 2A-2, #25) ─────────────────────────────────────────────────────
// Some leave types need a supporting document (e.g. an MC for sick leave). When leave_type.requires_
// document is set, requestLeave rejects a request that arrives without an attachment.
//
// Supporting-document config: these errors carry STRUCTURED fields (typeName, afterDays, ...) so the
// action layer can re-localize via getTranslations('leave.errors') before redirecting with ?error=.
// The English `message` stays as a fallback for tests/logs.
export class LeaveDocumentRequiredError extends Error {
  /** The (localized) leave-type name and, when the rule is conditioned on duration, the threshold. */
  readonly typeName?: string;
  readonly afterDays?: number;
  constructor(typeName?: string, afterDays?: number) {
    super(
      afterDays != null
        ? `A supporting document is required for ${typeName ?? 'this leave type'} exceeding ${afterDays} days.`
        : `A supporting document is required for ${typeName ?? 'this leave type'} (e.g. a medical certificate).`,
    );
    this.name = 'LeaveDocumentRequiredError';
    this.typeName = typeName;
    this.afterDays = afterDays;
  }
}

// Configurable backdated-leave restriction (0133): a non-HR request whose start date is older than the
// leave type's backdatingLimitDays window. Carries STRUCTURED fields (typeName, limitDays) so the action
// layer can re-localize via getTranslations('leave.errors') before redirecting with ?error=. HR admins
// (isAdmin) bypass this in requestLeave (the override path), so this only throws for ordinary employees.
export class LeaveBackdatingNotAllowedError extends Error {
  readonly typeName?: string;
  readonly limitDays: number;
  // Custom validation messages (custom-messages migration): when the leave type has an admin-authored
  // customMessages.backdatingLimitDays override, it is passed here and used VERBATIM as the Error message
  // instead of the interpolated default. The action-layer localizer (localizeLeaveError) detects a present
  // customMessage and renders it as-is — it does NOT re-localize or interpolate an admin-authored string.
  // Absent ⇒ the built-in localized default is shown (existing behaviour).
  readonly customMessage?: string;
  constructor(limitDays: number, typeName?: string, customMessage?: string) {
    super(customMessage ?? `${typeName ?? 'This leave type'} cannot be backdated more than ${limitDays} day(s).`);
    this.name = 'LeaveBackdatingNotAllowedError';
    this.typeName = typeName;
    this.limitDays = limitDays;
    this.customMessage = customMessage;
  }
}

// Minimum advance-notice rule (0159 / feedback 0b0fb6c3): a non-HR request submitted with less notice than
// the leave type's minAdvanceDays requires ("Annual Leave must be submitted at least 7 days before the leave
// start date"). Carries STRUCTURED fields (typeName, minDays) so the action layer can re-localize via
// getTranslations('leave.errors') before redirecting with ?error=. HR admins (isAdmin) bypass this in
// requestLeave (the override path, stamped for audit), so this only throws for ordinary employees. Mirrors
// LeaveBackdatingNotAllowedError above end-to-end.
export class LeaveAdvanceNoticeRequiredError extends Error {
  readonly typeName?: string;
  readonly minDays: number;
  // Custom validation messages (0147): when the leave type has an admin-authored customMessages.minAdvanceDays
  // override, it is passed here and used VERBATIM as the Error message instead of the interpolated default.
  // The action-layer localizer (localizeLeaveError) detects a present customMessage and renders it as-is —
  // it does NOT re-localize or interpolate an admin-authored string. Absent ⇒ the built-in localized default.
  readonly customMessage?: string;
  // Advance Notice — calendar days or working days (7daac043): WHICH READING refused this application, so
  // the localizer can say "7 working day(s)" rather than "7 day(s)" and the employee is not left counting
  // the wrong kind of day. Defaults to 'calendar_days' — the reading every leave type had before 0447 and
  // still has unless an administrator changed it — so a caller that omits it gets today's message exactly.
  // A CUSTOM message still wins over both: an admin-authored string is rendered verbatim, never re-worded.
  readonly dayType: AdvanceNoticeDayType;
  constructor(
    minDays: number,
    typeName?: string,
    customMessage?: string,
    dayType: AdvanceNoticeDayType = 'calendar_days',
  ) {
    super(
      customMessage ??
        `${typeName ?? 'This leave type'} must be submitted at least ${minDays} ${
          dayType === 'working_days' ? 'working ' : ''
        }day(s) before the leave start date.`,
    );
    this.name = 'LeaveAdvanceNoticeRequiredError';
    this.typeName = typeName;
    this.minDays = minDays;
    this.customMessage = customMessage;
    this.dayType = dayType;
  }
}

// 559b2b0e — HR's setting "When the minimum advance notice is not met, submit as Emergency Leave" is on for the leave type
// (Application Rules, Minimum Advance Notice) and there is no active Emergency Leave to submit the application as. Refused for
// everybody, an administrator too: under that setting an application with too little notice is never saved under the type that
// was chosen. A notice refusal like its parent, whose sentence names the setting, because only HR can put it right.
export class LeaveNoticeConversionUnavailableError extends LeaveAdvanceNoticeRequiredError {
  constructor(minDays: number, typeName?: string, dayType: AdvanceNoticeDayType = 'calendar_days') {
    super(minDays, typeName, undefined, dayType);
    this.message = `${typeName ?? 'This leave type'} is set to "When the minimum advance notice is not met, submit as Emergency Leave", but there is no active Emergency Leave type. Nothing was sent. Choose a start date with enough notice, or ask HR to make Emergency Leave active or to change the setting.`;
    this.name = 'LeaveNoticeConversionUnavailableError';
  }
}

// R5 Build #3 (backdating diagnose-first): a request that resolves to zero leave days — the range is empty
// (end before start) or every day in it is a non-working day (weekend/holiday) for a working_days type. This
// fires for admins AND ordinary employees, and is a common outcome of a BACKDATED single-day request that
// happens to land on a weekend/holiday. Previously thrown as a raw English `Error`, so a non-English-locale
// user (or an HR admin filing a backdated leave for someone) saw untranslated technical text via the
// localizeLeaveError fallback. Typed here so the action layer re-localizes it into the viewer's language.
export class LeaveNoDaysInRangeError extends Error {
  constructor() {
    super('No leave days in range (end before start, or all non-working)');
    this.name = 'LeaveNoDaysInRangeError';
  }
}

// Duplicate Leave Application Restriction (feedback d5e51c34): the leave type's duplicate_application_policy
// ('restrict_same' | 'restrict_any') blocked this submission/edit because a pending/approved application
// already overlaps the requested date range. Fires for BOTH ordinary employees and HR admins (double-booking
// is a data-integrity rule, not a permission the admin overrides). Typed so the action layer re-localizes it
// into the viewer's language via localizeLeaveError; the message text matches the reporter's requested copy.
export class DuplicateLeaveApplicationError extends Error {
  constructor() {
    super(
      'A leave application already exists for the selected date. Multiple leave applications on the same date are not allowed.',
    );
    this.name = 'DuplicateLeaveApplicationError';
  }
}

/**
 * 72fca31d — a second Marriage Leave application while one is still waiting for a decision.
 *
 * ⚠️ SCOPED TO THE MARRIAGE ROLE, DELIBERATELY, AND THIS IS NOT A GENERAL RULE. "One pending application
 * per leave type" would change how every other type behaves for every tenant, which nobody asked for:
 * two pending Annual Leave requests for two different weeks are ordinary and legitimate. Marriage Leave
 * is different because approving it WRITES THE EMPLOYEE'S MARITAL STATUS — two pending applications are
 * two pending claims to change the same fact, and whichever is approved second finds the employee no
 * longer single and is refused by the eligibility gate anyway, after the employee has waited for it.
 *
 * Carries the (localized) leave-type name so the action layer re-localizes via localizeLeaveError; the
 * English `message` is the fallback for tests and logs, and matches the reporter's requested copy.
 */
export class MarriageLeaveAlreadyPendingError extends Error {
  readonly typeName?: string;
  constructor(typeName?: string) {
    super(`You already have a ${typeName ?? 'Marriage Leave'} request pending approval.`);
    this.name = 'MarriageLeaveAlreadyPendingError';
    this.typeName = typeName;
  }
}

/**
 * 72fca31d — the SQL side of the marital-status write refused something core had already decided.
 *
 * Migration 0485's two SECURITY DEFINER functions re-derive "is this the Marriage Leave type" from the
 * request row, because they must not trust an argument. That restatement can drift from `leaveTypeIs`,
 * and a drift here is the 65f466e2 failure mode exactly — a designed behaviour that silently stops
 * running. So a refusal that core did not expect is LOUD: it rolls the approval (or the cancellation)
 * back rather than committing a half-applied decision.
 *
 * `not_single` / `not_married` / `not_caused_by_request` / `still_approved` are NOT refusals — they are
 * the lawful "nothing to do" answers and never reach this error.
 */
export class MarriageLeaveMaritalStatusWriteError extends Error {
  constructor(outcome: string, requestId: string) {
    super(`marriage-leave marital status write refused '${outcome}' for leave request ${requestId}`);
    this.name = 'MarriageLeaveMaritalStatusWriteError';
  }
}


// Supporting-document config, df384f3d: the leave type's Reason is Required, and the application has neither a reason nor a
// remark. Its name is older than the Reason setting; the leave tools' refusal code (remark_required) keeps it.
export class LeaveRemarkRequiredError extends Error {
  readonly typeName?: string;
  constructor(typeName?: string) {
    super(`A reason or an employee remark is required for ${typeName ?? 'this leave type'}.`);
    this.name = 'LeaveRemarkRequiredError';
    this.typeName = typeName;
  }
}

/** df384f3d — a leave type whose Reason is Required (lib/leave-reason-choice.ts) holds a reason or a remark. The forms that
 *  offer the list are held to a reason before this (resolveLeaveReasonForApplicationTx); this is the rule of every caller. */
function assertLeaveReasonOrRemark(
  type: { name: string; employeeRemarkRequired: boolean }, reason: string | null | undefined, remark: string | null,
): void {
  if (leaveReasonSettingOf(type) === 'required' && !remark && !reason?.trim()) throw new LeaveRemarkRequiredError(type.name);
}

// Supporting-document config: file type / size validation. Thrown at the /me action boundary BEFORE
// requestLeave commits (so a bad file never leaves an orphan pending request), and again as defence-in-
// depth inside addLeaveAttachment for any other caller.
const DOC_MIME_LABELS: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
};
export class LeaveDocumentTypeError extends Error {
  readonly allowed: string[];
  constructor(allowed: string[]) {
    const labels = allowed.map((m) => DOC_MIME_LABELS[m] ?? m).join(', ');
    super(`File type not allowed — accepted: ${labels}`);
    this.name = 'LeaveDocumentTypeError';
    this.allowed = allowed;
  }
}
export class LeaveDocumentSizeError extends Error {
  readonly maxMb: number;
  constructor(maxBytes: number) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    super(`File exceeds the ${maxMb} MB limit`);
    this.name = 'LeaveDocumentSizeError';
    this.maxMb = maxMb;
  }
}

/** A type's supporting-document rule, as needed by the pure validator. */
export type LeaveDocumentRule = { allowedMimeTypes?: string[] | null; maxDocBytes?: number | null };

/**
 * Pure file-type / size gate for a leave attachment. Empty/null allowedMimeTypes ⇒ no type restriction
 * (backward-compat). maxDocBytes null ⇒ fall back to the prior 10 MB ceiling. Called at the submission
 * boundary BEFORE the request commits, and inside addLeaveAttachment as defence-in-depth.
 */
export function validateLeaveDocument(
  rule: LeaveDocumentRule,
  file: { mimeType: string; sizeBytes: number },
): void {
  const allowed = rule.allowedMimeTypes ?? [];
  if (allowed.length > 0 && !allowed.includes(file.mimeType)) {
    throw new LeaveDocumentTypeError(allowed);
  }
  const max = rule.maxDocBytes ?? 10 * 1024 * 1024;
  if (file.sizeBytes > max) throw new LeaveDocumentSizeError(max);
}

/** Whole completed months from `start` to `asOf` (both ISO yyyy-mm-dd). */
function monthsBetween(start: string, asOf: string): number {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = asOf.split('-').map(Number);
  let months = (ey - sy) * 12 + (em - sm);
  if (ed < sd) months -= 1; // the day-of-month hasn't come round yet
  return Math.max(0, months);
}

/** Confirmation date an employee's probation status is derived from: finalConfirmationDate (canonical — it
 *  already folds in any probation extension) falling back to confirmationDate, else null. `asOf < date` ⇒ on
 *  probation; `asOf >= date` or a null date ⇒ NOT on probation (a legacy row with no confirmation date is
 *  treated as confirmed rather than blocked from a confirmed_only type). */
type ProbationEmp = { confirmationDate?: string | null; finalConfirmationDate?: string | null };
function onProbationAsOf(emp: ProbationEmp | undefined, asOf: string): boolean {
  const confDate = emp?.finalConfirmationDate ?? emp?.confirmationDate ?? null;
  return confDate != null && asOf < confDate;
}

/** The employee facts the two eligibility gates read. The eight org-assignment columns are OPTIONAL so a
 *  chokepoint that doesn't fetch them (or an employment with them all NULL) simply carries no org restriction —
 *  the value the gate compares against is `emp[key] ?? ''`, which no non-empty configured list ever matches. */
/**
 * 508d3acd — the IDENTITY facts, split out so `isProfileEligible`'s signature states what it cannot do.
 * There is no date here, which is the point: a predicate that cannot see `hiredOn` or a confirmation
 * date cannot accidentally grow a timing rule, and a caller that has no date (the reversal sweep reading
 * historic rows) is not forced to invent one.
 */
export type ProfileEligibilityEmp = {
  gender: string | null;
  marital: string | null;
  orgDivision?: string | null;
  orgBranch?: string | null;
  orgRegion?: string | null;
  orgLine?: string | null;
  orgSection?: string | null;
  orgTeam?: string | null;
  orgBase?: string | null;
  employmentCategory?: string | null;
};

type EligibilityEmp = ProfileEligibilityEmp & {
  hiredOn: string;
  confirmationDate?: string | null;
  finalConfirmationDate?: string | null;
};

/** True when `elig` carries ANY restriction — gender / marital / min-service / probation OR one of the eight
 *  org-assignment criteria. The chokepoints guard on this so the employee fetch is skipped only when the type
 *  is genuinely open to all, and so a newly-added criterion is picked up here rather than at each call site. */
export function hasAnyEligibilityRestriction(elig: LeaveEligibility | null | undefined): boolean {
  if (!elig) return false;
  // d272834b — through `eligibilityRuleList`, so a list of every picker option reports NO restriction here
  // too. Otherwise this probe would answer "restricted" for the eight types that store ["male","female"],
  // the employee fetch would run for them, and the two halves of the gate would be describing different
  // rules to each other.
  if (eligibilityRuleList(elig.gender, ELIGIBILITY_GENDERS).length > 0) return true;
  if (eligibilityRuleList(elig.maritalStatus, MARITAL_STATUSES).length > 0) return true;
  if (elig.minServiceMonths) return true;
  if (elig.probation) return true;
  for (const c of ORG_ASSIGNMENT_CRITERIA) {
    if (asList(elig[c.key]).length > 0) return true;
  }
  return false;
}

function assertEligible(
  elig: LeaveEligibility,
  emp: EligibilityEmp | undefined,
  asOf: string,
): void {
  // Multi-select (#badc5966): qualify if the employee's attribute matches ANY selected value (OR within a
  // field, AND across fields). An empty list carries no restriction. asList() normalizes legacy scalar rows.
  // d272834b — `eligibilityRuleList`, not `asList`: a list holding every option the picker offers is no
  // restriction, so it must not produce a refusal message either. The message below quotes the list, and
  // "available to male or female employees only" was never a sentence anyone meant to write.
  const genders = eligibilityRuleList(elig.gender, ELIGIBILITY_GENDERS);
  if (genders.length > 0 && !genders.includes(emp?.gender ?? '')) {
    throw new LeaveIneligibleError(`This leave type is available to ${genders.join(' or ')} employees only.`);
  }
  const maritals = eligibilityRuleList(elig.maritalStatus, MARITAL_STATUSES);
  if (maritals.length > 0 && !maritals.includes(emp?.marital ?? '')) {
    throw new LeaveIneligibleError(`This leave type requires marital status “${maritals.join(' or ')}”.`);
  }
  if (elig.minServiceMonths && (!emp || servedFor(elig.minServiceUnit, emp.hiredOn, asOf) < elig.minServiceMonths)) {
    // Unit-aware message (#f88f0a63): 'days' rules read as "N days", months (incl. absent unit) as "N months".
    const unitWord = elig.minServiceUnit === 'days' ? 'days' : 'months';
    throw new LeaveIneligibleError(`This leave type requires at least ${elig.minServiceMonths} ${unitWord} of service.`);
  }
  // Probation gate (d6bdbd55): confirmed_only blocks employees still on probation; probation_only blocks
  // employees who are already confirmed. A null confirmation date ⇒ not-on-probation (see onProbationAsOf).
  if (elig.probation) {
    const onProbation = onProbationAsOf(emp, asOf);
    if (elig.probation === 'confirmed_only' && onProbation) {
      throw new LeaveIneligibleError('This leave type is available to confirmed employees only (after probation).');
    }
    if (elig.probation === 'probation_only' && !onProbation) {
      throw new LeaveIneligibleError('This leave type is available to employees on probation only.');
    }
  }
  // Organisation Assignment criteria: OR within a field, AND across fields (identical to gender/marital). An
  // empty/absent list carries no restriction; a configured list requires the employee's stored org value to be
  // one of the chosen values. asList() normalizes a legacy scalar the same way it does for gender/marital.
  for (const c of ORG_ASSIGNMENT_CRITERIA) {
    const allowed = asList(elig[c.key]);
    if (allowed.length > 0 && !allowed.includes(emp?.[c.key] ?? '')) {
      throw new LeaveIneligibleError(`This leave type is available to employees in ${allowed.join(' or ')} only.`);
    }
  }
}

// ── Maternity paid-allowance eligibility (EA s.37, Phase-B #13 / ADR-0062) ────────────────────────────
// The 98-day maternity LEAVE is unconditional (the female-only gate above is the only check on the leave).
// The paid maternity ALLOWANCE is a SEPARATE entitlement that EA-1955 s.37 withholds when EITHER:
//   1. qualifying-service fails — she must have been employed at ANY time in the 4 months immediately before
//      confinement AND for a total of ≥90 days in the 9 months immediately before confinement, OR
//   2. she already has ≥5 surviving children at confinement (the 5th-child proviso).
// When withheld, the leave is still granted but UNPAID (allowance_eligible=false + a reason), which drives
// the existing leave_type.paid=false → unpaidDaysByEmployment payroll path.
export const MATERNITY_LEAVE_CODE = 'MATERNITY';
/** EA s.37: the maximum number of surviving children for which the paid allowance is still payable (the 5th+
 *  child is excluded). */
const MATERNITY_MAX_SURVIVING_CHILDREN = 5;

export type MaternityAllowanceReason = 'qualifying_service' | 'fifth_child';
export type MaternityAllowanceDecision = {
  eligible: boolean;
  reason?: MaternityAllowanceReason;
  /** Whether the s.37 qualifying-service test passed (independent of the 5th-child proviso). */
  qualifyingService: boolean;
};

/** Whole days from `start` (inclusive) to `end` (exclusive), both ISO yyyy-mm-dd. Negative if end < start. */
function daysBetween(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  return Math.round((e - s) / 86_400_000);
}

/** "Today" in the tenant's local (Asia/Kuala_Lumpur) calendar as ISO yyyy-mm-dd. Used so the backdating
 *  boundary is not UTC-skewed for a late-night request near MYT midnight (this is a Malaysia product). The
 *  action layer computes this and passes it into requestLeave; core defaults to it when a caller omits it.
 *  Canonical implementation lives in lib/hr-date.ts (shared with employment-status); re-exported here so
 *  the many existing importers keep their import path. */
export { todayInKualaLumpur };

/** Configurable backdated-leave restriction (0133). True when `startDate` is backdated beyond `limitDays`
 *  from `today` (both ISO yyyy-mm-dd). limitDays null ⇒ never blocked (existing behaviour). limitDays 0 ⇒
 *  any past date is blocked (start must be today or later). daysBetween(start, today) is positive when start
 *  is before today and negative for a future date, so future dates are never blocked. Pure + `today`-
 *  injectable for deterministic tests. */
export function exceedsBackdatingLimit(startDate: string, today: string, limitDays: number | null): boolean {
  if (limitDays == null) return false;
  return daysBetween(startDate, today) > limitDays;
}

/** Advance Notice — calendar days or working days (feedback 7daac043, migration 0447). The UNIT a leave
 *  type's minimum advance-notice requirement is read in. 'calendar_days' counts every day on the wall
 *  calendar; 'working_days' counts only the days the employee is actually rostered to work. Stored as TEXT
 *  + CHECK rather than a pgEnum (the 0338 lesson, see the schema comment) and given its reading in exactly
 *  one function, resolveAdvanceNoticeDayType() below. */
export type AdvanceNoticeDayType = 'calendar_days' | 'working_days';

/** THE ONE PLACE the stored column is turned into a reading. NULL — which is every leave_type row in every
 *  existing database, since 0447 backfills nothing — means calendar days, and so does anything unrecognised
 *  (a hand-edited row must not leave the engine guessing). Mirrors how maxConsecutiveUnit is resolved in
 *  resolveApplicationLengthLimit. */
export function resolveAdvanceNoticeDayType(stored: string | null | undefined): AdvanceNoticeDayType {
  return stored === 'working_days' ? 'working_days' : 'calendar_days';
}

/** How much notice a request submitted on `today` actually GIVES for a leave starting on `startDate`,
 *  measured in `dayType`'s unit (both ISO yyyy-mm-dd). Pure + `today`-injectable, like every other rule
 *  helper in this file.
 *
 *  THE WINDOW IS HALF-OPEN, [today, startDate) — and that is what makes the two units agree at the
 *  boundary. Calendar 7 has always meant "7 whole days before the start date" (daysBetween is exclusive of
 *  the end), so the start date itself must not be counted in EITHER unit; counting it in the working-days
 *  branch would quietly make "7 working days" one day laxer than "7 calendar days" on a week with no
 *  weekend in it.
 *
 *  calendar_days ⇒ daysBetween(today, startDate): positive for a future start, NEGATIVE for a backdated
 *  one, which is exactly the pre-0447 arithmetic and why a backdated request has always lacked notice.
 *  working_days ⇒ the number of dates in that window the employee is rostered to work and that are not
 *  holidays (isWorkingDay, the same membership test the deduction engine uses). A backdated start yields
 *  an EMPTY window and therefore 0, which still lacks any positive requirement — the semantics are
 *  preserved, not the sign.
 *
 *  `workingDaysIso` / `holidays` are only consulted on the working-days branch; callers on the calendar
 *  branch pass neither and issue no extra queries at all. Omitted on the working branch they fall back to
 *  the Mon–Fri default and no holidays, the same fallback resolveSchedule takes for a company with no
 *  attendance policy. */
export function noticeDaysGiven(
  today: string,
  startDate: string,
  dayType: AdvanceNoticeDayType,
  workingDaysIso?: number[],
  holidays?: Set<string>,
  rotationKindOn?: (date: string) => WeekDayKind | null,
): number {
  if (dayType !== 'working_days') return daysBetween(today, startDate);
  const roster = workingDaysIso ?? DEFAULT_WORKING_DAYS_ISO;
  const hols = holidays ?? new Set<string>();
  const end = Date.parse(`${startDate}T00:00:00Z`);
  let n = 0;
  for (let t = Date.parse(`${today}T00:00:00Z`); t < end; t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const rotated = rotationKindOn?.(date);
    if (!hols.has(date) && (rotated ? rotated === 'full' || rotated === 'half' : roster.includes(isoWeekday(date)))) n++;
  }
  return n;
}

/** Minimum advance-notice rule (0159), read in a configurable unit since 7daac043 / migration 0447. True
 *  when `startDate` arrives with fewer than `minDays` days of notice from `today`, counted in `dayType`.
 *  minDays null ⇒ never blocked (existing behaviour). Exactly minDays of notice is allowed ("at least N
 *  days before"). A backdated start always lacks notice — consistent with "must be submitted at least N
 *  days before the start date" (the separate backdating gate may fire first; both are checked before any
 *  write). minDays 0 ⇒ only past start dates lack notice on the calendar reading (start must be today or
 *  later). Pure + `today`-injectable for deterministic tests, mirroring exceedsBackdatingLimit. */
export function lacksMinAdvanceNoticeIn(
  startDate: string,
  today: string,
  minDays: number | null,
  dayType: AdvanceNoticeDayType,
  workingDaysIso?: number[],
  holidays?: Set<string>,
): boolean {
  if (minDays == null) return false;
  return noticeDaysGiven(today, startDate, dayType, workingDaysIso, holidays) < minDays;
}

/** The CALENDAR-basis reading of the rule, kept at its original 3-argument signature so every pre-0447
 *  importer (and the tests that pin the pre-0447 arithmetic) keeps working unchanged. A thin wrapper, not a
 *  second implementation: there is one rule and one place it is computed. */
export function lacksMinAdvanceNotice(startDate: string, today: string, minDays: number | null): boolean {
  return lacksMinAdvanceNoticeIn(startDate, today, minDays, 'calendar_days');
}

/**
 * 4b0e76ae — THE ONE year list every entitlement-year picker offers: a COMPUTED RANGE, three years back
 * through six years forward, oldest first. Pure + `currentYear`-injectable for deterministic tests.
 *
 * WHY IT IS COMPUTED AND NOT READ. Both pickers (the Generate Entitlement page and the Run Earned Accrual
 * selector) used to derive their years from the managed `leave_year_config` records. That module is gone —
 * its screen, all five writers and every row — so a table-backed dropdown would render permanently empty
 * with nothing able to fill it. A computed range needs no setup and nothing to maintain.
 *
 * WHY IT REACHES BACK THREE YEARS, which is the part not to trim. The Run Earned Accrual selector previously
 * built `currentYear .. currentYear + 6` and leaned on the configured records for anything earlier, so a
 * forward-only range would silently REMOVE the ability to run earned accrual for a past year. Reaching back
 * three years is what makes the "nothing is lost" promise true. The one accepted difference, stated to the
 * reporter in plain words, is that the selector now opens on the CURRENT year rather than the newest
 * configured one.
 */
export const ENTITLEMENT_YEARS_BACK = 3;
export const ENTITLEMENT_YEARS_FORWARD = 6;
export function entitlementYearOptions(currentYear: number): number[] {
  const span = ENTITLEMENT_YEARS_BACK + ENTITLEMENT_YEARS_FORWARD + 1;
  return Array.from({ length: span }, (_, i) => currentYear - ENTITLEMENT_YEARS_BACK + i);
}

/** Subtract whole calendar months from an ISO date, clamping the day to the target month's length. */
function subtractMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1 - months, 1));
  const ty = base.getUTCFullYear();
  const tm = base.getUTCMonth(); // 0-based
  const dim = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const day = Math.min(d, dim);
  return `${ty}-${String(tm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * EA s.37 maternity paid-ALLOWANCE eligibility. Pure (no DB), unit-testable. Returns the decision the
 * service applies as a per-request OVERRIDE of the maternity leave-type paid default:
 *   - qualifying service met AND survivingChildren < 5 → { eligible: true }
 *   - qualifying service FAILS                          → { eligible: false, reason: 'qualifying_service' }
 *   - qualifying met but survivingChildren ≥ 5          → { eligible: false, reason: 'fifth_child' }
 * Qualifying-service precedence: when BOTH fail, 'qualifying_service' is reported (it is the threshold check).
 * Qualifying service = employed at any time in the 4 months immediately before confinement AND for ≥90 days
 * in the 9 months immediately before confinement (computed from hiredOn vs the confinement date).
 */
export function maternityAllowanceEligibility(
  hiredOn: string,
  confinementDate: string,
  survivingChildren: number,
): MaternityAllowanceDecision {
  // Employed at any time in the 4 months immediately before confinement: the employment [hiredOn, …)
  // overlaps the window [conf−4mo, conf) iff she was hired strictly before confinement (hiredOn ≥ conf would
  // mean she was not yet employed at confinement at all).
  const employedInFourMonthWindow = hiredOn < confinementDate;
  // ≥90 days in the 9 months immediately before confinement: days employed inside [conf−9mo, conf).
  const nineMonthsBefore = subtractMonths(confinementDate, 9);
  const windowStart = hiredOn > nineMonthsBefore ? hiredOn : nineMonthsBefore;
  const daysInNineMonthWindow = Math.max(0, daysBetween(windowStart, confinementDate));
  const qualifyingService = employedInFourMonthWindow && daysInNineMonthWindow >= 90;

  if (!qualifyingService) {
    return { eligible: false, reason: 'qualifying_service', qualifyingService: false };
  }
  if (survivingChildren >= MATERNITY_MAX_SURVIVING_CHILDREN) {
    return { eligible: false, reason: 'fifth_child', qualifyingService: true };
  }
  return { eligible: true, qualifyingService: true };
}

/**
 * 508d3acd — THE IDENTITY HALF OF THE GATE, ON ITS OWN: who this leave type is FOR, with no question of
 * when they may take it. Gender, marital status and the organisation-assignment criteria — the facts that
 * say "this type is not for this person at all".
 *
 * ⚠️ WHY IT IS SPLIT OUT, AND WHY MIN-SERVICE AND PROBATION ARE DELIBERATELY NOT IN IT. Those two are
 * TIMING rules about taking leave ("you must have served three months first"), not statements about who
 * the type belongs to. Two callers need the identity half without the timing half and would otherwise
 * each have grown their own copy of the matching logic:
 *
 *   · THE YEAR-OPEN GRANT. Granting Maternity Leave to a man is wrong on the day he joins and wrong
 *     forever; granting Annual Leave to somebody with three weeks' service is not wrong at all, and
 *     applying the timing rule there would silently skip every new joiner at the year boundary.
 *   · THE BALANCE READ's no-activity tail. The reporter asked, in these words, that minimum service must
 *     NOT hide a leave card.
 *
 * `isLeaveEligible` below is this plus the timing rules, so there is ONE definition of each half and the
 * apply gate keeps the exact behaviour it has always had.
 */
/**
 * ⚠️ WHAT AN UNRECORDED ATTRIBUTE MEANS, AND WHY EVERY CALLER MUST SAY. An employee whose gender is
 * blank matches no configured list, so `'unknown'` decides whether a missing FACT counts as a missing
 * QUALIFICATION. The two answers are both right, for different questions:
 *
 *   · `'exclude'` — hide it, and (since 73ddd5a1) do not grant it. Correct for a DISPLAY decision:
 *     showing a Maternity card to someone we cannot place is worse than showing nothing, and the
 *     reporter was told in writing that an incomplete profile loses the card.
 *   · `'allow'`  — let it through. Mandatory for any decision that TAKES DAYS AWAY. On the reporting
 *     account 55 of 75 active employees have no gender recorded, and six live leave types listed
 *     ["male","female"] — which restricts nobody, and which `'exclude'` would read as excluding almost
 *     the whole workforce. A year-open under that rule would grant those 55 nothing on six types; a
 *     reversal sweep under it would take real Annual Leave off 33 people because a field is blank.
 *     Both were caught by a production dry run, neither by the suite.
 *
 * ⚠️ 73ddd5a1 (r338) — THIS BULLET USED TO SAY "GRANTS OR TAKES AWAY DAYS", AND THE GRANT HALF IS NOW
 * THE OWNER'S DECISION THE OTHER WAY. Updated rather than deleted, because the incident above is still
 * the reason the dial exists. What makes the reversal safe is NOT a change of mind about the incident:
 * it is d272834b's universal-list rule in `eligibilityRuleList`, which removed the FALSE restrictions
 * that made `'exclude'` catastrophic. The policy is never consulted for a field whose configured list
 * holds every picker option, so the 33-person case cannot recur through this dial. The reporter's words:
 * "If the required information is blank or missing, no leave entitlement should be granted. The
 * entitlement should only be applied once the relevant employee information has been updated in the
 * system." See the call site in `openLeaveYear` for the measured blast radius, and
 * `test/73ddd5a1-blank-profile-grant-gate.test.ts` for the regression guard. The REVERSAL sweep
 * (`scripts/reverse-ineligible-leave-grants.ts`) stays on `'allow'`: granting a day we may owe is
 * recoverable, taking one away on a blank field is not.
 *
 * There is no default. A caller that has not thought about it cannot compile.
 */
export type UnknownAttributePolicy = 'exclude' | 'allow';

export function isProfileEligible(
  elig: LeaveEligibility | null | undefined,
  emp: ProfileEligibilityEmp | undefined,
  unknown: UnknownAttributePolicy,
): boolean {
  if (!elig) return true;
  // Multi-select (#badc5966): qualify on ANY selected value within a field, AND across fields. `asList`
  // normalizes a legacy scalar.
  const fails = (configured: readonly string[], value: string | null | undefined): boolean => {
    if (configured.length === 0) return false; // no restriction on this field
    const v = value ?? '';
    if (v === '') return unknown === 'exclude'; // the fact is missing, not contradicted
    return !configured.includes(v);
  };
  // d272834b — `eligibilityRuleList` normalises a list of EVERY picker option to the empty list, so `fails`
  // takes its "no restriction on this field" exit and `unknown` is never consulted for it. That is what
  // makes an employee with a blank gender keep all eight of the types that store ["male","female"], under
  // EITHER policy — the regression guard for the incident recorded above UnknownAttributePolicy.
  if (fails(eligibilityRuleList(elig.gender, ELIGIBILITY_GENDERS), emp?.gender)) return false;
  if (fails(eligibilityRuleList(elig.maritalStatus, MARITAL_STATUSES), emp?.marital)) return false;
  for (const c of ORG_ASSIGNMENT_CRITERIA) {
    if (fails(asList(elig[c.key]), emp?.[c.key])) return false;
  }
  return true;
}

/** Boolean form of the eligibility gate (assertEligible throws; this just answers). Used by reads to
 *  show an employee only the leave types they could actually take (2F-1 / R18). Identity half +
 *  the timing rules; see isProfileEligible for why the split exists. */
export function isLeaveEligible(
  elig: LeaveEligibility | null | undefined,
  emp: EligibilityEmp | undefined,
  asOf: string,
): boolean {
  if (!elig) return true;
  // 'exclude' preserves this gate's behaviour to the letter: it has always compared `emp.gender ?? ''`
  // against the configured list, so an unrecorded attribute has always refused. Changing that here would
  // silently widen who may APPLY for a restricted leave type.
  if (!isProfileEligible(elig, emp, 'exclude')) return false;
  if (elig.minServiceMonths && (!emp || servedFor(elig.minServiceUnit, emp.hiredOn, asOf) < elig.minServiceMonths))
    return false;
  // Probation gate (d6bdbd55) — mirrors assertEligible so reads hide a type the employee can't take.
  if (elig.probation) {
    const onProbation = onProbationAsOf(emp, asOf);
    if (elig.probation === 'confirmed_only' && onProbation) return false;
    if (elig.probation === 'probation_only' && !onProbation) return false;
  }
  // Organisation Assignment criteria are the identity half and live in isProfileEligible above — checked
  // there, once, so this function and the grant gate cannot drift on what "in scope" means.
  return true;
}

export async function leaveBalance(tx: Tx, employmentId: string, leaveTypeId: string): Promise<number> {
  const [row] = await tx
    .select({ bal: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
    .from(leaveLedger)
    .where(and(eq(leaveLedger.employmentId, employmentId), eq(leaveLedger.leaveTypeId, leaveTypeId)));
  return Number(row?.bal ?? 0);
}

/** Balance Deduction Source (feedback cdf9ca48) — the leave type whose BALANCE an application of
 *  `leaveTypeId` is checked against and debited from. Returns `leaveTypeId` itself when the type has no
 *  configured source, which is every type until an administrator changes one, so every existing caller keeps
 *  reading the same ledger it always did.
 *
 *  ONE read, no walk: updateLeaveType refuses a source that itself has a source, so the graph is at most one
 *  hop deep and cycles cannot exist. Resolving here rather than at each call site matters because the
 *  submit-time guard and the approval-time debit MUST agree on which ledger they are talking about — if they
 *  ever disagreed, an application could clear submission and then be refused at approval, or debit a balance
 *  nobody had checked. substrate: read-only, no event. */
export async function resolveBalanceSourceTypeId(tx: Tx, leaveTypeId: string): Promise<string> {
  const [row] = await tx
    .select({ src: leaveType.balanceSourceTypeId })
    .from(leaveType)
    .where(eq(leaveType.id, leaveTypeId))
    .limit(1);
  return row?.src ?? leaveTypeId;
}

/** Read the source ledger and every borrowing type's pending reservations in one snapshot. */
async function readLeaveBalancePositionTx(tx:Tx,employmentId:string,leaveTypeId:string,excludeRequestId?:string){
  const [row]=await tx.execute<{balance:string;taken:string;pending:string}>(sql`
    with source as (
      select coalesce((select balance_source_type_id from public.leave_type where id=${leaveTypeId}::uuid),${leaveTypeId}::uuid) as id
    ), ledger as (
      select coalesce(sum(l.days),0) as balance,
        coalesce(-sum(l.days) filter (where l.entry_type='debit'),0) as taken
      from public.leave_ledger l
      where l.employment_id=${employmentId}::uuid and l.leave_type_id=(select id from source)
    ), reserved as (
      select coalesce(sum(${daysFromBalanceSql(sql`r.days`,sql`r.unpaid_days`)}),0) as pending
      from public.leave_request r
      where r.employment_id=${employmentId}::uuid and r.status='pending'
        ${excludeRequestId?sql`and r.id<>${excludeRequestId}::uuid`:sql``}
        and r.leave_type_id in (
          select id from source
          union all
          select id from public.leave_type where balance_source_type_id=(select id from source)
        )
    )
    select ledger.balance,ledger.taken,reserved.pending from ledger cross join reserved
  `);
  return {balance:Number(row.balance),taken:Number(row.taken),pending:Number(row.pending)};
}

/** ea12f4c1 — what a No Balance type shows where a balance position is asked for. */
const NO_BALANCE_POSITION = Object.freeze({ balance: 0, taken: 0, pending: 0 });

/** The submission and edit guard uses the same source ledger and reservations as the Apply form.
 * An edit excludes its own pending request so only the new amount is tested. */
export async function availableLeaveBalance(
  tx: Tx,
  employmentId: string,
  leaveTypeId: string,
  excludeRequestId?: string,
): Promise<number> {
  const {balance,pending}=await readLeaveBalancePositionTx(tx,employmentId,leaveTypeId,excludeRequestId);
  return round2(balance-pending);
}

// ── 2e1666ba Part 3: Event / Lifetime Quota — the request-side half (the arithmetic is core/leave-compute.ts) ──

/** The roles whose statutory rules the Event / Lifetime Quota may not replace: Annual Leave (EA s.60E, and the
 *  earning methods), Maternity (s.37) and Paternity (s.60FA). Role first, the seeded code when unclassified —
 *  the same question the DB CHECK of migration 9600 asks. */
export const EVENT_CYCLE_REFUSED_ROLES = ['annual', 'maternity', 'paternity'] as const satisfies readonly LeaveTypeRole[];

/** Is the Event / Lifetime Quota refused for this type? */
export function eventCycleRefusedFor(lt: { role?: string | null; code?: string | null } | null | undefined): boolean {
  return EVENT_CYCLE_REFUSED_ROLES.some((role) => leaveTypeIs(lt, role));
}

/** `leave_ledger.reason` of one event's approval credits (and their releases). */
export function eventQuotaReason(eventDate: string): string {
  return `${EVENT_QUOTA_REASON}:${eventDate}`;
}

/** The event date an event-cycle application must carry: an ISO calendar date, or EventDateRequiredError. */
function requireEventDate(leaveTypeName: string, eventDate: string | null | undefined): string {
  const value = (eventDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new EventDateRequiredError(leaveTypeName);
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) throw new EventDateRequiredError(leaveTypeName);
  return value;
}

/** Refuses `chargedDays` past the quota, naming the rule that refuses them. */
function assertEventQuotaCovers(leaveTypeName: string, status: EventQuotaStatus, chargedDays: number): void {
  const limit = eventQuotaRefusal(status, chargedDays);
  if (limit) throw new EventLeaveQuotaExceededError({ leaveTypeName, limit, status, requestedDays: round2(chargedDays) });
}

/**
 * Where one event stands for one employment and one event-cycle type: ONE statement over that employment's own
 * applications of the type that name an event date, grouped by the date. A pending application counts its charged
 * days (days less any unpaid part); an approved one counts what its approval debited (the net of the ledger rows
 * sourced to it), so a per-date partial approval or a part-cancellation counts only the days kept. Rejected and
 * cancelled applications count nothing. `excludeRequestId` leaves out the application being decided or edited.
 * `eventDate` null asks where a NEW event would stand (the apply summary before a date is entered).
 */
export async function readEventQuotaTx(
  tx: Tx,
  p: { employmentId: string; leaveTypeId: string; eventDate: string | null; excludeRequestId?: string },
  config: EventQuotaConfig,
): Promise<EventQuotaStatus> {
  const uses = await readEventQuotaUsesTx(tx, p.employmentId, [p.leaveTypeId], p.excludeRequestId);
  return eventQuotaStatus(config, uses.get(p.leaveTypeId) ?? [], p.eventDate);
}

/** The use behind `readEventQuotaTx`, for one or more event-cycle types of ONE employment in ONE statement, keyed by
 *  leave type and ordered by event date. */
async function readEventQuotaUsesTx(
  tx: Tx,
  employmentId: string,
  leaveTypeIds: readonly string[],
  excludeRequestId?: string,
): Promise<Map<string, EventQuotaUse[]>> {
  const out = new Map<string, EventQuotaUse[]>();
  if (leaveTypeIds.length === 0) return out;
  const rows = await tx.execute<{ leave_type_id: string; event_date: string; days: string }>(sql`
    select r.leave_type_id::text as leave_type_id, r.event_date::text as event_date,
      coalesce(sum(case when r.status = 'pending' then r.days - coalesce(r.unpaid_days, 0)
        else coalesce((select -sum(l.days) from public.leave_ledger l where l.source_request_id = r.id), 0) end), 0) as days
    from public.leave_request r
    where r.employment_id = ${employmentId}::uuid and r.leave_type_id = any(${`{${leaveTypeIds.join(',')}}`}::uuid[])
      and r.status in ('pending', 'approved') and r.event_date is not null
      ${excludeRequestId ? sql`and r.id <> ${excludeRequestId}::uuid` : sql``}
    group by r.leave_type_id, r.event_date
    order by r.leave_type_id, r.event_date
  `);
  for (const row of rows) {
    const list = out.get(String(row.leave_type_id)) ?? [];
    list.push({ eventDate: String(row.event_date), days: Number(row.days) });
    out.set(String(row.leave_type_id), list);
  }
  return out;
}

/** A cancellation gave `restoredDays` back to an event-cycle type's ledger: release as much of that event's approval
 *  credit, so the type's ledger returns to where it stood before the approval. Nothing for any other request. */
async function releaseEventQuotaCreditTx(
  tx: Tx,
  ctx: SessionContext,
  req: { employmentId: string; leaveTypeId: string; startDate: string; eventDate: string | null },
  restoredDays: number,
): Promise<void> {
  if (req.eventDate == null || !(restoredDays > 0)) return;
  const reason = eventQuotaReason(req.eventDate);
  const [held] = await tx
    .select({ credit: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
    .from(leaveLedger)
    .where(and(eq(leaveLedger.employmentId, req.employmentId), eq(leaveLedger.leaveTypeId, req.leaveTypeId), eq(leaveLedger.reason, reason)));
  const release = round2(Math.min(restoredDays, Number(held?.credit ?? 0)));
  if (release <= 0) return;
  await tx.insert(leaveLedger).values({
    tenantId: ctx.tenantId,
    employmentId: req.employmentId,
    leaveTypeId: req.leaveTypeId,
    entryType: 'adjustment',
    days: (-release).toFixed(2),
    reason,
    effectiveOn: req.startDate,
  });
}

/**
 * Employee apply-popup entitlement summary (Pending / Taken / Balance / Available) for ONE
 * (employment, leave type) pair.
 *
 * Deliberately NOT routed through core/read.ts leaveBalances: that function drops visible_to_employee=false
 * types and filters its no-activity tail through isLeaveEligible, while the apply dropdown renders the
 * unfiltered listLeaveTypes — so a selectable type could have no row at all there. Aggregating over one pair
 * means a type with no ledger and no pending rows returns 0 / 0 / 0 rather than nothing.
 *
 * `balance` is the RAW ledger balance, GROSS of pending — the same figure the balance table surfaces as
 * Balance (6574c6b4) and the same leaveBalance() call previewLeaveDeduction assigns to balanceAvailable.
 *
 * `available` is that balance MINUS the pending reservation — feedback 082fa566's re-fix. r74 renamed the
 * popup's third column from Balance to Available and left the value alone, so the popup read 13.5 where the
 * leave type's own Leave Summary card read 8.5; the 5.0 difference was the employee's own submitted-but-
 * undecided request, which the word "Available" promises has already been taken off. It is computed from the
 * SAME ledger and pending reservation projection the guard uses, so it is availableLeaveBalance() by
 * construction rather than by coincidence — the r72 (cdf9ca48) invariant that the popup and the submit-time
 * guard cannot diverge now covers the figure the employee actually reads, not just the Pending line. Both are
 * returned so the popup can show the subtraction (Balance − Pending Approval = Available) rather than a bare
 * result the reporter had no way to check.
 *
 * ESS gating is NOT applied here: essViewConfig is returned raw and the caller decides (app/leave/actions.ts),
 * because the admin on-behalf path must never be gated. substrate: read-only, no event.
 */
export async function leaveTypeApplySummary(
  ctx: SessionContext,
  p: { employmentId: string; leaveTypeId: string; eventDate?: string | null },
): Promise<{
  pending: number;
  taken: number;
  balance: number;
  available: number;
  /**
   * 3fb1a611 (r299) — Replacement Leave only: unused credit expiring within 30 days (core/toil.ts
   * replacementExpiringSoonTx). NULL for every other type, which has no per-credit expiry to speak of, and
   * NULL for Replacement Leave too on a tenant without the `toil` module (fix pass D8: no register, no figure).
   */
  expiringSoon: number | null;
  essViewConfig: Record<string, boolean> | null;
  /** 2e1666ba Part 3 — present only for an Event / Lifetime Quota type: where the event named by `eventDate` (a new
   *  event when absent) stands against the quota. `available` is then that event's quota rather than a ledger
   *  figure, because such a type has no ledger grant. Absent for every other type. */
  eventQuota?: EventQuotaStatus;
}> {
  return withTenant(ctx, async (tx) => {
    // Balance Deduction Source (cdf9ca48): report the balance the employee will actually spend. A borrowing
    // type has no ledger of its own, so reading its own would show a flat 0.0 Available directly above a real
    // day count — the same "0.0 / 0.0 / 0.0" nonsense the panel already suppresses for Emergency Leave.
    const [lt] = await tx
      .select({
        essViewConfig: leaveType.essViewConfig, role: leaveType.role, code: leaveType.code,
        entitlementType: leaveType.entitlementType,
        // 2e1666ba Part 3 — the Event / Lifetime Quota (NULL on every other type, so no further read for them).
        yearCycleOverride: leaveType.yearCycleOverride, eventDaysPerEvent: leaveType.eventDaysPerEvent,
        eventMaxEvents: leaveType.eventMaxEvents, eventMaxTotalDays: leaveType.eventMaxTotalDays,
      })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    // ea12f4c1 — a No Balance type keeps none: no ledger is read, and days left from an earlier setting are not shown.
    const noBalance = leaveTypeHasNoBalance(lt);
    const {balance,taken,pending}=noBalance?NO_BALANCE_POSITION:await readLeaveBalancePositionTx(tx,p.employmentId,p.leaveTypeId);
    const eventConfig = noBalance ? null : eventQuotaConfig(lt);
    const eventDate = p.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(p.eventDate) ? p.eventDate : null;
    const eventQuota = eventConfig
      ? await readEventQuotaTx(tx, { employmentId: p.employmentId, leaveTypeId: p.leaveTypeId, eventDate }, eventConfig)
      : undefined;
    return {
      pending: round2(pending),
      taken: round2(taken),
      balance: round2(balance),
      // Not clamped at zero: an overdrawn type must read the same negative figure the guard measures, or the
      // popup would understate how far the employee is already committed.
      available: round2(balance - pending),
      // 2e1666ba Part 3 — an event-cycle type has no ledger grant: its Available is the quota the submission will
      // measure against instead (same key, so its place in the object is unchanged).
      ...(eventQuota ? { available: eventQuota.available, eventQuota } : {}),
      // 3fb1a611 fix pass (D8) — and ONLY while the tenant's Leave Credit register is live (the paid `toil`
      // module). Without it there are no credits to expire, so the figure is not "0", it is not a thing: null,
      // and the Apply form draws exactly main@60a40452's summary (components/leave-duration-fields.tsx renders
      // the column only for a number). Asked second, so no other leave type reaches an entitlement question.
      expiringSoon:
        leaveTypeIs(lt, 'replacement') && leaveCreditRegisterLive(ctx)
          ? await replacementExpiringSoonTx(tx, p.employmentId, todayInKualaLumpur())
          : null,
      essViewConfig: (lt?.essViewConfig ?? null) as Record<string, boolean> | null,
    };
  });
}

/** One leave type's apply-popup summary — `leaveTypeApplySummary`'s own return shape. */
export type LeaveTypeApplySummary = Awaited<ReturnType<typeof leaveTypeApplySummary>>;

/**
 * r397 — `leaveTypeApplySummary` for SEVERAL leave types of ONE employee, in ONE transaction and a fixed number
 * of statements, keyed by leave type id. The My Leave dashboard asked the single read once per card: one
 * transaction and six statements per leave type, every one a `where leave_type_id = $1` repeat of the last.
 *
 * THE SAME FIGURES, BY THE SAME SQL, GROUPED — never re-derived in JavaScript:
 *   · the source of each type     — `balance_source_type_id`, one `id in (…)` read (resolveBalanceSourceTypeId:
 *                                    the type's own id when it has no source or is not visible);
 *   · balance                     — `coalesce(sum(days), 0)` per SOURCE, `group by leave_type_id` (leaveBalance);
 *   · taken                       — `coalesce(-sum(days) filter (where entry_type = 'debit'), 0)` per source;
 *   · the spenders of each source — the source plus every type whose source it is;
 *   · pending                     — `coalesce(sum(days - coalesce(unpaid_days, 0)), 0)` over each source's OWN
 *                                    spender set, summed in SQL per source; so a request
 *                                    is counted for every source whose set holds its type, exactly as the
 *                                    per-source read counted it — and never twice within one set;
 *   · essViewConfig / role / code — the asked type's own row (the same select, `id in (…)`);
 *   · expiringSoon                — replacementExpiringSoonTx, for a Replacement Leave type while the Leave
 *                                    Credit register is live, as before; asked once, it reads no leave type.
 * A missing group is the empty sum: 0, which is what `coalesce(sum(…), 0)` returned for the single read.
 * The rounding is the single read's own (`round2` of the same numbers). The single read is untouched and
 * remains what the Apply popup and every other caller use.
 */
export async function leaveTypeApplySummaries(
  ctx: SessionContext,
  employmentId: string,
  leaveTypeIds: readonly string[],
  existingTx?: Tx,
  /** Bundled own leave inputs (core/own-leave-inputs.ts): the five statements below are answered from them for the
   *  employment and transaction they were read for; every figure is the same `round2` of the same numbers. */
  inputs?: OwnLeaveInputs,
): Promise<Map<string, LeaveTypeApplySummary>> {
  if (leaveTypeIds.length === 0) return new Map();
  const read = (tx: Tx) => leaveTypeApplySummariesTx(tx, ctx, employmentId, leaveTypeIds, inputs);
  if (existingTx) {
    await assertReadCompositionPrincipalTx(existingTx, ctx);
    return read(existingTx);
  }
  return withTenant(ctx, read);
}

/** `leaveTypeApplySummaries` inside a transaction the caller opened for `ctx` itself (8c6b510b: the My Leave dashboard's own). A
 *  caller that was HANDED a transaction goes through the function above, which proves the login on it first. */
export async function leaveTypeApplySummariesTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  leaveTypeIds: readonly string[],
  inputs?: OwnLeaveInputs,
): Promise<Map<string, LeaveTypeApplySummary>> {
  const ids = [...new Set(leaveTypeIds)];
  if (ids.length === 0) return new Map();
  {
    const own = inputs?.answers(tx, employmentId) ? inputs : undefined;
    const typeColumns = {
      id: leaveType.id, src: leaveType.balanceSourceTypeId, essViewConfig: leaveType.essViewConfig, role: leaveType.role, code: leaveType.code,
      entitlementType: leaveType.entitlementType,
      // 2e1666ba Part 3 — the Event / Lifetime Quota (NULL on every other type).
      yearCycleOverride: leaveType.yearCycleOverride, eventDaysPerEvent: leaveType.eventDaysPerEvent,
      eventMaxEvents: leaveType.eventMaxEvents, eventMaxTotalDays: leaveType.eventMaxTotalDays,
    };
    const typeQuery = tx.select(typeColumns).from(leaveType).where(inArray(leaveType.id, ids));
    const typeRows = own
      ? own.typeRows<Awaited<typeof typeQuery>[number]>(typeColumns, (type) => ids.includes(type.id))
      : await typeQuery;
    const typeById = new Map(typeRows.map((r) => [r.id, r]));
    const sourceOf = new Map(ids.map((id) => [id, typeById.get(id)?.src ?? id]));
    // ea12f4c1 — a No Balance type names no ledger, as in the single read: its figures are 0 and none is read for it.
    const measuredIds = ids.filter((id) => !leaveTypeHasNoBalance(typeById.get(id)));
    const sources = [...new Set(measuredIds.map((id) => sourceOf.get(id)!))];
    const [balanceRows, takenRows, borrowerRows] = sources.length === 0 ? ([[], [], []] as const) : own
      ? ([own.ledgerBalanceBySourceType(sources), own.ledgerTakenBySourceType(sources),
          own.typeRows<{ id: string; src: (typeof leaveType.$inferSelect)['balanceSourceTypeId'] }>({ id: leaveType.id, src: leaveType.balanceSourceTypeId },
            (type) => type.balanceSourceTypeId !== null && sources.includes(type.balanceSourceTypeId))] as const)
      : await Promise.all([
      tx
        .select({ typeId: leaveLedger.leaveTypeId, bal: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
        .from(leaveLedger)
        .where(and(eq(leaveLedger.employmentId, employmentId), inArray(leaveLedger.leaveTypeId, sources)))
        .groupBy(leaveLedger.leaveTypeId),
      tx
        .select({
          typeId: leaveLedger.leaveTypeId,
          taken: sql<string>`coalesce(-sum(${leaveLedger.days}) filter (where ${leaveLedger.entryType} = 'debit'), 0)`,
        })
        .from(leaveLedger)
        .where(and(eq(leaveLedger.employmentId, employmentId), inArray(leaveLedger.leaveTypeId, sources)))
        .groupBy(leaveLedger.leaveTypeId),
      tx
        .select({ id: leaveType.id, src: leaveType.balanceSourceTypeId })
        .from(leaveType)
        .where(inArray(leaveType.balanceSourceTypeId, sources)),
    ]);
    // Each source's spender set, de-duplicated within the set (the single read's `inArray` is a set too).
    const spenders = new Map(sources.map((src) => [src, new Set<string>([src])]));
    for (const b of borrowerRows) if (b.src != null) spenders.get(b.src)?.add(b.id);
    const pairSrc: string[] = [];
    const pairType: string[] = [];
    for (const [src, set] of spenders) {
      for (const t of set) {
        pairSrc.push(src);
        pairType.push(t);
      }
    }
    const pendingRows = pairSrc.length === 0 ? [] : own ? own.pendingBySource(pairSrc, pairType) : (await tx.execute(
      sql`select m.src::text as src, coalesce(sum(${daysFromBalanceSql(leaveRequest.days, leaveRequest.unpaidDays)}), 0) as pending
          from unnest(${`{${pairSrc.join(',')}}`}::uuid[], ${`{${pairType.join(',')}}`}::uuid[]) as m(src, type_id)
          join ${leaveRequest} on ${leaveRequest.leaveTypeId} = m.type_id
          where ${leaveRequest.employmentId} = ${employmentId} and ${leaveRequest.status} = 'pending'
          group by m.src`,
    )) as unknown as { src: string; pending: string }[];
    const balanceBy = new Map(balanceRows.map((r) => [r.typeId, Number(r.bal ?? 0)]));
    const takenBy = new Map(takenRows.map((r) => [r.typeId, r.taken]));
    const pendingBy = new Map(pendingRows.map((r) => [r.src, Number(r.pending ?? 0)]));
    let expiring: Promise<number> | null = null;
    // 2e1666ba Part 3 — an Event / Lifetime Quota type reads the quota a NEW event would have, as the Apply form does
    // before a date is entered: one more statement, and only when one of the asked types is on the event cycle.
    const eventConfigs = new Map(measuredIds.flatMap((id) => { const c = eventQuotaConfig(typeById.get(id)); return c ? [[id, c] as const] : []; }));
    const eventUses = await readEventQuotaUsesTx(tx, employmentId, [...eventConfigs.keys()]);
    const out = new Map<string, LeaveTypeApplySummary>();
    for (const id of ids) {
      const sourceTypeId = sourceOf.get(id)!;
      const lt = typeById.get(id);
      const position = leaveTypeHasNoBalance(lt) ? NO_BALANCE_POSITION : {
        balance: balanceBy.get(sourceTypeId) ?? 0, taken: Number(takenBy.get(sourceTypeId) ?? 0), pending: pendingBy.get(sourceTypeId) ?? 0,
      };
      const { balance, pending } = position;
      const eventConfig = eventConfigs.get(id);
      const eventQuota = eventConfig ? eventQuotaStatus(eventConfig, eventUses.get(id) ?? [], null) : undefined;
      const expiringSoon =
        leaveTypeIs(lt, 'replacement') && leaveCreditRegisterLive(ctx)
          ? await (expiring ??= replacementExpiringSoonTx(tx, employmentId, todayInKualaLumpur()))
          : null;
      out.set(id, {
        pending: round2(pending),
        taken: round2(position.taken),
        balance: round2(balance),
        available: round2(balance - pending),
        expiringSoon,
        essViewConfig: (lt?.essViewConfig ?? null) as Record<string, boolean> | null,
        // 2e1666ba Part 3 — as leaveTypeApplySummary: an event-cycle type's Available is the quota left.
        ...(eventQuota ? { available: eventQuota.available, eventQuota } : {}),
      });
    }
    return out;
  }
}

// ── Shared Leave Group enforcement (r88, feedback 1ef1cf95; the rules themselves R44 4c48fd1f + r82a) ──
// The two rules are unchanged and both enforcement points are unchanged — APPLY and APPROVAL. What moved is
// WHERE the group is looked up: a group is now tenant-level with leave-type members (leave_shared_group /
// _member, migration 0342), so resolving one no longer starts from the employee's benefit scheme.
//
// The scheme resolution that used to open this section (resolveSchemeIdForEmployment) is gone with it. It
// existed solely to answer "which scheme's pools apply to this employee", and there is no such question any
// more: the group applies to the leave TYPE, for everyone. The scheme-based ENTITLEMENT resolution is a
// different thing and lives on untouched in buildSchemeEntitlementResolver.

/** THE SINGLE PLACE "consecutive days" is given units (r82a 1ef1cf95; made SELECTABLE by c6ffa725 rev 2).
 *
 *  The reporter's rule is "each application is capped at N consecutive days". r82a read that as CALENDAR
 *  days spanned by the application — start..end inclusive, weekends and public holidays counted — and the
 *  approved plan explicitly invited a rejection if working days were meant. The reporter came back and
 *  asked for the CHOICE, per leave type, which is what `unit` now is. This function is still the whole
 *  change: it is the only place either reading is produced, and there is deliberately no second span
 *  helper anywhere.
 *
 *    'calendar_days' — the span, start..end inclusive. Both dates are ISO yyyy-mm-dd and are read as UTC
 *      midnights, so no timezone can shift it. Friday→Monday is 4.
 *    'working_days'  — `chargedDays`, i.e. the days the application ACTUALLY COSTS, already computed by the
 *      caller with the leave type's own counting mode, day-type inclusion and duration. It is not
 *      recomputed here: a second working-day count beside the one that charges the ledger is exactly the
 *      silent disagreement this area exists to avoid. Friday→Monday is 2.
 *
 *  The shared-leave-group cap has no unit column and is always read as 'calendar_days' — that is the
 *  reading r82a shipped and test/shared-leave-group-max-days.test.ts pins it. */
function applicationSpanDays(p: {
  startDate: string;
  endDate: string;
  /** Days this application charges as leave — requestLeave's `days`. Only read for 'working_days'. */
  chargedDays: number;
  unit: ConsecutiveLeaveUnit;
}): number {
  if (p.unit === 'working_days') return round2(Math.max(0, p.chargedDays));
  const start = Date.parse(`${p.startDate}T00:00:00Z`);
  const end = Date.parse(`${p.endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
}

/**
 * ONE COMPOSITION, NOT ONE SOURCE — the per-application length rule (c6ffa725 rev 2).
 *
 * TWO configured limits can cap the length of a single application:
 *
 *   1. the LEAVE TYPE's own Maximum Consecutive Leave (leave_type.max_consecutive_days + _unit, 0343), and
 *   2. the SHARED LEAVE GROUP's max_days_per_application (leave_shared_group, 1ef1cf95), which applies to
 *      every member type of the group and is always read in calendar days.
 *
 * Two independent caps on the same application CAN disagree, and a silent disagreement is unanswerable for
 * the employee who was refused — which is precisely why test/shared-leave-group-single-mechanism.test.ts
 * exists. The answer is not to forbid the second scope; it is to refuse to let them be independent. This
 * function is the ONLY place either cap is compared with an application, exactly as entitledDays is the
 * only place three entitlement sources are composed into one day figure.
 *
 * THE RULE: the STRICTER limit binds — it can only ever tighten, never loosen what the group already
 * promised. "Stricter" is the SMALLEST SLACK, slack = cap − measured in that limit's own unit. When both
 * limits read calendar days (the common case) `measured` is identical for both, so smallest slack is
 * literally MIN(typeCap, groupCap) — the rule stated in the approved plan. When the type's unit is working
 * days the two figures are not commensurable as bare numbers, and slack is the one comparison that stays
 * meaningful: it asks "how close is this application to each limit", which is the question a cap answers.
 *
 * Returns the binding limit, or null when the application is within every configured cap. The TIE-BREAK is
 * the leave type, the narrower scope: if both bind by exactly the same margin, the employee is told about
 * the rule attached to the type they actually chose.
 */
export function bindingApplicationLengthLimit(
  candidates: readonly ApplicationLengthLimit[],
): ApplicationLengthLimit | null {
  const breached = candidates.filter((c) => c.cap > 0 && c.measured > c.cap);
  if (breached.length === 0) return null;
  const slack = (c: ApplicationLengthLimit) => c.cap - c.measured;
  const rank = (c: ApplicationLengthLimit) => (c.scope === 'leave_type' ? 0 : 1);
  return [...breached].sort((a, bb) => slack(a) - slack(bb) || rank(a) - rank(bb))[0];
}

async function readSharedLeaveGroupLimit(tx: Tx, leaveTypeId: string) {
  // The group (if any) this leave type belongs to. The unique index on (tenant, leave_type) means there is
  // at most one, so no ordering or tie-break is needed to make this deterministic.
  const [group] = await tx
    .select({
      id: leaveSharedGroup.id,
      name: leaveSharedGroup.name,
      totalLimitDays: leaveSharedGroup.totalLimitDays,
      maxDaysPerApplication: leaveSharedGroup.maxDaysPerApplication,
    })
    .from(leaveSharedGroupMember)
    .innerJoin(leaveSharedGroup, eq(leaveSharedGroup.id, leaveSharedGroupMember.groupId))
    .where(eq(leaveSharedGroupMember.leaveTypeId, leaveTypeId))
    .limit(1);
  return group;
}

type SharedLeaveGroupLimit = NonNullable<Awaited<ReturnType<typeof readSharedLeaveGroupLimit>>>;

/**
 * THE ONE PLACE a per-application length cap is compared with an application (c6ffa725 rev 2).
 *
 * Gathers every configured cap on how long a SINGLE application may be, measures the application in each
 * cap's own unit, hands them to bindingApplicationLengthLimit, and throws the refusal that NAMES the limit
 * which bound. Two caps exist:
 *
 *   - the LEAVE TYPE's Maximum Consecutive Leave (0343) — calendar OR working days, the administrator's
 *     choice, because "3 days" means different things over a weekend and the reporter asked to say which;
 *   - the SHARED LEAVE GROUP's max_days_per_application (1ef1cf95) — always calendar days, the reading
 *     r82a shipped, unchanged.
 *
 * Both NULL is the state of every database that has not been configured, so this is a query-and-return
 * no-op until an administrator sets one. The STRICTER binds; see bindingApplicationLengthLimit for why
 * "one composition" is what the single-mechanism invariant actually asks for, and why two SOURCES with one
 * composition is not the thing that guard forbids.
 *
 * CALLED AT BOTH SUBMISSION AND APPROVAL, for the reason every rule in this file is: a submit-only check is
 * walked straight through by anything already pending when the cap is set or tightened, and an
 * approval-only check lets an employee file applications that will all be refused later.
 */
async function enforceApplicationLengthLimit(
  tx: Tx,
  group: SharedLeaveGroupLimit | undefined,
  p: {
    leaveTypeId: string;
    startDate: string;
    /** The application's last date — a calendar-unit cap measures this span. */
    endDate: string;
    /** Days this application CHARGES — what a working-days cap measures. Already computed by the caller
     *  with the type's counting mode; never recomputed here (one working-day count, not two). */
    chargedDays: number;
  },
  config?: Pick<typeof leaveType.$inferSelect, 'name' | 'maxConsecutiveDays' | 'maxConsecutiveUnit'> | null,
): Promise<void> {
  if (p.chargedDays <= 0) return;
  const lt = config === undefined ? (await tx
    .select({
      name: leaveType.name,
      maxConsecutiveDays: leaveType.maxConsecutiveDays,
      maxConsecutiveUnit: leaveType.maxConsecutiveUnit,
    })
    .from(leaveType)
    .where(eq(leaveType.id, p.leaveTypeId))
    .limit(1))[0] : config;
  const candidates: ApplicationLengthLimit[] = [];
  if (lt?.maxConsecutiveDays != null) {
    const cap = Number(lt.maxConsecutiveDays);
    // The DB CHECK and the write-time validator both refuse a non-positive cap and a missing unit, but the
    // guards are restated so a hand-edited row cannot refuse every application of a type or leave the unit
    // to be guessed at. An unrecognised unit falls back to the calendar reading r82a shipped.
    if (Number.isFinite(cap) && cap > 0) {
      const unit: ConsecutiveLeaveUnit = lt.maxConsecutiveUnit === 'working_days' ? 'working_days' : 'calendar_days';
      candidates.push({
        scope: 'leave_type',
        name: lt.name,
        cap,
        unit,
        measured: applicationSpanDays({ ...p, unit }),
      });
    }
  }
  if (group?.maxDaysPerApplication != null) {
    const cap = Number(group.maxDaysPerApplication);
    if (Number.isFinite(cap) && cap > 0) {
      candidates.push({
        scope: 'shared_group',
        name: group.name,
        cap,
        unit: 'calendar_days',
        measured: applicationSpanDays({ ...p, unit: 'calendar_days' }),
      });
    }
  }

  const bound = bindingApplicationLengthLimit(candidates);
  if (!bound) return;
  // The refusal NAMES the limit that bound and the configuration to change. Two classes, because the fix is
  // in two different screens: the leave type, or the shared leave group.
  if (bound.scope === 'leave_type') {
    throw new LeaveTypeApplicationTooLongError({
      leaveTypeName: bound.name,
      maxConsecutiveDays: bound.cap,
      unit: bound.unit,
      requestedSpanDays: bound.measured,
    });
  }
  throw new CombinedLeaveApplicationTooLongError(bound.name, bound.cap, bound.measured);
}

/** Shared-leave-group guard: if the requested leave type belongs to a group, enforce the group's SHARED
 *  ANNUAL TOTAL (R44 4c48fd1f) — sum the employee's per-cycle usage ACROSS ALL member types (pending +
 *  approved, minus the request being re-evaluated) and reject when adding `requestedDays` would breach the
 *  group's shared total. The cycle is the calendar leave year of `startDate` (mirrors the tenant's
 *  calendar-year leave_year_config keying). A no-op when the type is in no group, so tenants with no groups
 *  are unchanged.
 *
 *  THE GROUP'S OTHER RULE, its per-application cap (r82a 1ef1cf95), USED TO LIVE HERE and moved out in
 *  c6ffa725 rev 2 — see enforceApplicationLengthLimit above, which every caller of this function calls
 *  first. It moved because the leave type gained a cap of its own and two places deciding how long one
 *  application may be is the disagreement this whole area is built to prevent. The rule itself, its error
 *  and its calendar-days reading are all unchanged.
 *
 *  The two rules refuse with DIFFERENT named errors — "your year is spent" is not "this one is too long".
 *
 *  r88 1ef1cf95: the lookup is now `leaveTypeId -> group`, with no benefit-scheme dimension. That REMOVES a
 *  per-employee dimension: two employees on different schemes can no longer be subject to different shared
 *  limits over the same leave types. Intended, and the reason the tables were renamed rather than patched.
 *  Both call sites (requestLeave, the approval path) are unchanged — this is a re-point, not a rewrite. */
async function enforceSharedLeaveGroupLimit(
  tx: Tx,
  group: SharedLeaveGroupLimit | undefined,
  p: {
    employmentId: string;
    startDate: string;
    requestedDays: number;
    excludeRequestId?: string;
  },
): Promise<void> {
  if (p.requestedDays <= 0) return;
  if (!group) return;
  // The shared annual total. (The group's per-application cap was checked before this function ran — see
  // enforceApplicationLengthLimit; leaving a copy of it here would recreate the two-places-decide problem
  // that composition exists to prevent.)
  const total = Number(group.totalLimitDays);
  // All member leave types of the group.
  const members = await tx
    .select({ leaveTypeId: leaveSharedGroupMember.leaveTypeId })
    .from(leaveSharedGroupMember)
    .where(eq(leaveSharedGroupMember.groupId, group.id));
  const memberTypeIds = members.map((m) => m.leaveTypeId);
  if (memberTypeIds.length === 0) return;
  // Per-cycle usage across all member types = pending + approved requests whose start falls in the same
  // calendar year, minus the request being re-evaluated (avoids double-counting on the approval path).
  // 46afcc48: the window comes from `sharedGroupCycleWindow` so the figure the employee reads on their
  // Leave tab is summed over the identical cycle. Same dates, one definition.
  //
  // NOTE WHAT IS *NOT* HERE, because 46afcc48 is a display request and this is the enforcement: no member
  // type's visibility, and no group placement, is consulted anywhere in this function. Hiding a member —
  // or the whole group — cannot move this verdict, and a test pins exactly that.
  const { start: windowStart, end: windowEnd } = sharedGroupCycleWindow(p.startDate);
  const [used] = await tx
    .select({ total: sql<string>`coalesce(sum(${leaveRequest.days}), 0)` })
    .from(leaveRequest)
    .where(
      and(
        eq(leaveRequest.employmentId, p.employmentId),
        inArray(leaveRequest.leaveTypeId, memberTypeIds),
        inArray(leaveRequest.status, ['pending', 'approved']),
        gte(leaveRequest.startDate, windowStart),
        lte(leaveRequest.startDate, windowEnd),
        ...(p.excludeRequestId ? [sql`${leaveRequest.id} <> ${p.excludeRequestId}`] : []),
      ),
    );
  const usedDays = Number(used?.total ?? 0);
  if (round2(usedDays + p.requestedDays) > total) {
    throw new CombinedLeaveLimitExceededError(group.name, total);
  }
}

/**
 * Application Limits (feedback c6ffa725) — THE LEAVE-YEAR WINDOW the annual application limit is measured
 * over, as an inclusive [start, end] ISO pair.
 *
 * The boundary is read from the CYCLE, which `resolveLeaveYearCycle` resolves from the leave TYPE's own
 * `year_cycle_override` falling back to the company's `leave_cycle`. That is the settled home for the
 * question after 9816a5ad — `leave_policy` is deliberately not consulted, and neither is any second notion
 * of "the year" invented here.
 *
 * `earnedCycleStart` is REUSED rather than restated. It is the existing, engine-wide definition of where an
 * employee's anniversary cycle begins (hire-MONTH granularity, yyyy-mm-01), and the accrual engine already
 * measures the year that way. A limit that counted over a subtly different window from the one the accrual
 * engine grants over would be a second, quietly-disagreeing definition of the leave year — which is exactly
 * the duplication the consolidation removed. A calendar cycle (including 'a2c', which resolves to calendar)
 * is 1 Jan → 31 Dec, matching the combined-pool window and `leave_year_config`'s calendar keying.
 *
 * The end is computed by UTC date arithmetic on the date-only string, the convention the rest of this file
 * uses: date-only maths in UTC is exact, and no instant is being converted, so no timezone is involved.
 */
export function leaveYearWindow(
  hiredOn: string,
  onDate: string,
  cycle: string | null | undefined,
): { start: string; end: string } {
  const start = earnedCycleStart(hiredOn, onDate, cycle);
  const [sy, sm, sd] = start.split('-').map(Number);
  // One year on, minus one day — Date.UTC normalises the 29-Feb case (2024-02-29 + 1y ⇒ 2025-03-01, minus a
  // day ⇒ 2025-02-28) rather than producing an impossible date.
  const end = new Date(Date.UTC(sy + 1, sm - 1, sd) - 86_400_000).toISOString().slice(0, 10);
  return { start, end };
}

/**
 * ad9cb5c5 — the periods an application ceiling can be measured over.
 *
 * 'leave_year'    the employee's own leave year (hire-date or calendar-anchored per the company cycle)
 * 'calendar_year' 1 January to 31 December, which equals the leave year ONLY when the leave year starts
 *                 in January — the whole reason both are offered
 * 'employment'    the entire employment. A rehire is a new employment and legitimately starts fresh.
 */
export const APPLICATION_LIMIT_PERIODS = ['leave_year', 'calendar_year', 'employment'] as const;
export type ApplicationLimitPeriod = (typeof APPLICATION_LIMIT_PERIODS)[number];

/** NULL / unknown ⇒ 'leave_year', which is what every row written before migration 0352 means. Unknown is
 *  folded into the default rather than thrown on: a hand-edited row must not make every application of a
 *  type unanswerable, the same reasoning as the non-positive-limit guard below. */
export function resolveApplicationLimitPeriod(raw: string | null | undefined): ApplicationLimitPeriod {
  return (APPLICATION_LIMIT_PERIODS as readonly string[]).includes(raw ?? '')
    ? (raw as ApplicationLimitPeriod)
    : 'leave_year';
}

/**
 * The [start, end] window an application ceiling counts over. Pure — no database — so the period arithmetic
 * is testable without a fixture, which is the part most likely to be got wrong.
 *
 * 'employment' returns the hire date to the application date rather than an open-ended range, because the
 * usage query filters on `start_date BETWEEN start AND end`: an unbounded end would need a different query
 * shape, and a far-future sentinel would silently include applications dated beyond the one being judged.
 * Counting up to and including the application's own start date is what "how many have you had so far"
 * means, and it makes the rule independent of when it is evaluated.
 */
export function applicationLimitWindow(p: {
  period: ApplicationLimitPeriod;
  hiredOn: string;
  startDate: string;
  cycle: string | null | undefined;
}): { start: string; end: string } {
  if (p.period === 'calendar_year') {
    const year = p.startDate.slice(0, 4);
    return { start: `${year}-01-01`, end: `${year}-12-31` };
  }
  if (p.period === 'employment') {
    // An application dated BEFORE the hire date would invert the range and match nothing; clamp so the
    // window is always well-formed and such a request is judged against its own day.
    const start = p.hiredOn <= p.startDate ? p.hiredOn : p.startDate;
    return { start, end: p.startDate };
  }
  return leaveYearWindow(p.hiredOn, p.startDate, p.cycle);
}

/**
 * bc512dc3 — the floor check, shared by requestLeave and editLeaveRequest so the two cannot drift.
 *
 * Only meaningful when allow_negative_balance is ON: with it off, the caller has already refused any
 * negative at all, and migration 0352's CHECK makes "floor without permission" unrepresentable anyway.
 *
 * `available` is passed in rather than re-read, because the callers resolve it against the BALANCE SOURCE
 * (cdf9ca48) and, on the edit path, excluding the request's own reservation. Re-reading it here would
 * quietly measure a different balance from the one the caller just gated on.
 */
function enforceMaxNegativeBalance(
  lt: { name: string; maxNegativeBalance: string },
  p: { available: number; requestedDays: number },
): void {
  const floor = Number(lt.maxNegativeBalance);
  // The database rejects non-positive floors. Do not apply an invalid legacy floor.
  if (!Number.isFinite(floor) || floor <= 0) return;
  if (round2(p.available - p.requestedDays) < -floor) {
    throw new NegativeLeaveBalanceLimitExceededError({
      leaveTypeName: lt.name,
      maxNegativeBalance: floor,
      availableDays: round2(p.available),
      requestedDays: p.requestedDays,
    });
  }
}

/**
 * Application Limits (feedback c6ffa725, migration 0335) — refuse an application that would push the
 * employee past this leave TYPE's maximum days per leave year.
 *
 * NULL ⇒ no limit, and that is the state of every leave type in every existing database, so this is a no-op
 * until an administrator deliberately types a figure in. There is no default (see migration 0335).
 *
 * WHAT IT COUNTS: days APPLIED FOR — every pending and approved request of this type whose start date falls
 * inside the same leave year, minus the request being re-evaluated. Not the balance, not the ledger: the
 * whole point of the setting is that it works for types with NO balance. It therefore reads exactly the same
 * shape of usage the combined-pool rule already reads, over a window resolved from the leave type's own
 * Leave Year Type instead of a hardcoded calendar year.
 *
 * WHAT IT DOES NOT TOUCH: entitlement, accrual, earning method, carry-forward, rounding, the ledger and the
 * balance shown in Leave Summary. Nothing below writes.
 *
 * CALLED AT BOTH SUBMISSION AND APPROVAL, for the reason the shared-group cap is: a submit-only check is
 * bypassed by anything already pending when the limit is set or tightened, and an approval-only check lets
 * an employee file applications that will all be refused later. Neither alone is enforcement.
 */
async function enforceLeaveYearApplicationLimit(
  tx: Tx,
  p: {
    employmentId: string;
    leaveTypeId: string;
    /** The application's FIRST date — the leave year it falls in is the year that is charged. */
    startDate: string;
    requestedDays: number;
    excludeRequestId?: string;
  },
  config?: Pick<typeof leaveType.$inferSelect, 'name' | 'maxDaysPerLeaveYear' | 'maxDaysPeriod' | 'yearCycleOverride'> | null,
): Promise<void> {
  if (p.requestedDays <= 0) return;
  const lt = config === undefined ? (await tx
    .select({
      name: leaveType.name,
      maxDaysPerLeaveYear: leaveType.maxDaysPerLeaveYear,
      maxDaysPeriod: leaveType.maxDaysPeriod,
      yearCycleOverride: leaveType.yearCycleOverride,
    })
    .from(leaveType)
    .where(eq(leaveType.id, p.leaveTypeId))
    .limit(1))[0] : config;
  // NULL ⇒ unlimited. A non-positive figure is refused by the DB CHECK and by the write-time validator, but
  // the guard is restated here so a hand-edited row cannot refuse every application of a type.
  if (!lt || lt.maxDaysPerLeaveYear == null) return;
  const limit = Number(lt.maxDaysPerLeaveYear);
  if (!Number.isFinite(limit) || limit <= 0) return;

  const [emp] = await tx
    .select({ companyId: employment.companyId, hiredOn: employment.hiredOn })
    .from(employment)
    .where(eq(employment.id, p.employmentId))
    .limit(1);
  if (!emp) return;
  const [co] = await tx
    .select({ leaveCycle: company.leaveCycle })
    .from(company)
    .where(eq(company.id, emp.companyId))
    .limit(1);
  // ad9cb5c5 — the window the ceiling is counted over. NULL ⇒ 'leave_year', so every type configured before
  // this existed keeps counting exactly as it did.
  //
  // Each branch resolves a real window; none of them takes the year off the date. 'calendar_year' is the
  // only one that legitimately can, and it is written out explicitly so the difference from 'leave_year' is
  // visible at the call site rather than hidden in a helper — the two coincide ONLY when the leave year
  // starts in January, and reading one as the other is the whole reason this option was asked for.
  const period = resolveApplicationLimitPeriod(lt.maxDaysPeriod);
  const { start, end } = applicationLimitWindow({
    period,
    hiredOn: String(emp.hiredOn),
    startDate: p.startDate,
    cycle: resolveLeaveYearCycle(lt.yearCycleOverride, co?.leaveCycle ?? null),
  });

  const [used] = await tx
    .select({ total: sql<string>`coalesce(sum(${leaveRequest.days}), 0)` })
    .from(leaveRequest)
    .where(
      and(
        eq(leaveRequest.employmentId, p.employmentId),
        eq(leaveRequest.leaveTypeId, p.leaveTypeId),
        inArray(leaveRequest.status, ['pending', 'approved']),
        gte(leaveRequest.startDate, start),
        lte(leaveRequest.startDate, end),
        ...(p.excludeRequestId ? [sql`${leaveRequest.id} <> ${p.excludeRequestId}`] : []),
      ),
    );
  const usedDays = round2(Number(used?.total ?? 0));
  if (round2(usedDays + p.requestedDays) > limit) {
    throw new LeaveYearApplicationLimitExceededError({
      leaveTypeName: lt.name,
      maxDaysPerLeaveYear: limit,
      usedDays,
      requestedDays: p.requestedDays,
      yearStart: start,
      yearEnd: end,
      period,
    });
  }
}

// ── Emergency Leave (0106) ─────────────────────────────────────────────────────────────────────────
// EL is an APPLICATION TYPE ONLY (no balance, no ledger). On submission requestLeave decomposes it into
// up to two ordinary child requests over the same dates: an ANNUAL request for the AL-covered portion and
// an UNPAID request for the remainder, linked by a shared parent_group_id. Everything downstream
// (approval chain, balance gate, ledger debit, payroll, history) reuses the existing code paths unchanged.
export const EMERGENCY_LEAVE_CODE = 'EMERGENCY';

/**
 * 65f466e2 — THE ROLE MARKER, and why every comparison above should now go through it.
 *
 * `EMERGENCY_LEAVE_CODE` and `STATUTORY_APPLY_CODES` are the codes the PACK SEEDS. They are kept, because
 * the seed still writes them and the backfill still matches on them — but they were never safe to compare
 * a tenant's catalogue against. Production's catalogue was not seeded: its codes are EL, RL, MTL, PTL, so
 * every `code === 'EMERGENCY'` comparison in this file was silently false and the behaviour behind it never
 * ran. `leave_type.role` is the tenant-independent answer to "what IS this type".
 *
 * NULL role = unclassified = pre-65f466e2 behaviour. Every reader below therefore asks the role FIRST and
 * falls back to the code, which is what keeps a tenant nobody has classified working exactly as before.
 * The vocabulary and `leaveTypeIs` live in lib/leave-type-role.ts, for the modules that cannot import this one.
 */
export { LEAVE_TYPE_ROLES, leaveTypeIs, type LeaveTypeRole };

/** The roles whose right to APPLY is statutory (EA 1955 s.60E/s.60F/s.37/s.60FA) — the role-side twin of
 *  STATUTORY_APPLY_CODES. Emergency is NOT here: it is locked against editing, not statutorily applicable. */
export const STATUTORY_APPLY_ROLES: readonly LeaveTypeRole[] = [
  'annual',
  'sick',
  'hospitalization',
  'maternity',
  'paternity',
];

/** Is this type one whose right to apply is statutory? Role first, seeded codes as the fallback. */
export function isStatutoryApplyType(lt: { role?: string | null; code?: string | null } | null | undefined): boolean {
  if (lt == null) return false;
  if (lt.role != null && lt.role !== '') return STATUTORY_APPLY_ROLES.includes(lt.role as LeaveTypeRole);
  return (STATUTORY_APPLY_CODES as readonly string[]).includes((lt.code ?? '').toUpperCase());
}

// ── Marriage Leave (72fca31d) ──────────────────────────────────────────────────────────────────────
//
// THREE RULES, ALL SCOPED TO THE `marriage` ROLE and to nothing else:
//   2. one pending application at a time (assertNoPendingMarriageLeave, below);
//   3. final approval flips a Single employee to Married (applyMarriageLeaveMaritalStatusTx);
//   4. cancelling or revoking that leave puts it back — but only when THAT application is provably what
//      changed it (revertMarriageLeaveMaritalStatusTx).
//
// Rule 1 of the reporter's five ("only Single may apply") needed no code: it is `leave_type.eligibility`
// {"maritalStatus":["single"]}, already configured, narrowing the dropdown through isProfileEligible and
// refused independently by assertEligible. Rule 5 ("employees cannot edit marital status") needed none
// either: /me renders the field read-only and the employee's only route is a profile-change request.

/** Every non-archived leave type in scope that plays the `marriage` role, resolved through `leaveTypeIs`
 *  rather than through a second SQL spelling of it — so this and every other reader of the marker can
 *  never disagree about which rows are Marriage Leave. Usually one row; a tenant may legitimately have
 *  more than one (migration 0485 warns when it finds that) and the pending rule spans all of them,
 *  because they are all "a Marriage Leave request" to the employee looking at the screen. */
async function marriageLeaveTypeIdsTx(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ id: leaveType.id, role: leaveType.role, code: leaveType.code })
    .from(leaveType)
    .where(isNull(leaveType.archivedAt));
  return rows.filter((r) => leaveTypeIs(r, 'marriage')).map((r) => r.id);
}

/**
 * Rule 2 — refuse a second Marriage Leave application while one is still pending a decision.
 *
 * ⚠️ WHERE THIS LIVES, AND WHY. At the SAME chokepoint as the eligibility gate (requestLeave and
 * editLeaveRequest, immediately after `assertEligible`), which is the server-side authority both the
 * /me apply form and the /leave form submit through. It is deliberately NOT a fourth filter in
 * `mayAppearInApplyMenu`: removing Marriage Leave from the dropdown would answer "why can't I apply"
 * with silence, where this answers it with the sentence the reporter asked for. The dropdown and the
 * API therefore cannot disagree, because there is exactly one rule and the screen surfaces its refusal.
 *
 * The check runs ONLY when the type applied for plays the marriage role, so nothing else pays for it —
 * no extra query on any other leave type's path.
 */
async function assertNoPendingMarriageLeave(
  tx: Tx,
  p: {
    lt: { role?: string | null; code?: string | null; name?: string | null } | null | undefined;
    employmentId: string;
    /** The request being EDITED, which must not count as its own duplicate. */
    excludeRequestId?: string;
  },
): Promise<void> {
  if (!leaveTypeIs(p.lt, 'marriage')) return;
  const typeIds = await marriageLeaveTypeIdsTx(tx);
  if (typeIds.length === 0) return;
  const [row] = await tx
    .select({ id: leaveRequest.id })
    .from(leaveRequest)
    .where(
      and(
        eq(leaveRequest.employmentId, p.employmentId),
        eq(leaveRequest.status, 'pending'),
        inArray(leaveRequest.leaveTypeId, typeIds),
        p.excludeRequestId ? sql`${leaveRequest.id} <> ${p.excludeRequestId}` : undefined,
      ),
    )
    .limit(1);
  if (row) throw new MarriageLeaveAlreadyPendingError(p.lt?.name ?? undefined);
}

/** The outcome codes migration 0485's two writers return that mean "lawfully nothing to do". Anything
 *  else is a refusal core did not expect, and `assertWriteOutcome` throws on it. */
const MARRIAGE_NO_OP_OUTCOMES = new Set(['not_single', 'not_married', 'not_caused_by_request', 'still_approved']);

async function callMaritalStatusWriter(tx: Tx, fn: 'set_married' | 'revert_single', requestId: string): Promise<string> {
  const res =
    fn === 'set_married'
      ? await tx.execute(sql`select app.marriage_leave_set_married(${requestId}::uuid) as outcome`)
      : await tx.execute(sql`select app.marriage_leave_revert_single(${requestId}::uuid) as outcome`);
  const outcome = (res as unknown as { outcome: string | null }[])[0]?.outcome ?? 'not_found';
  if (outcome !== 'changed' && !MARRIAGE_NO_OP_OUTCOMES.has(outcome)) {
    throw new MarriageLeaveMaritalStatusWriteError(outcome, requestId);
  }
  return outcome;
}

/**
 * Rule 3 — on FINAL approval, Single becomes Married, in the approval's own transaction.
 *
 * ⚠️ THE WRITE GOES THROUGH A SECURITY DEFINER FUNCTION, NOT `tx.update(person)`, AND THAT IS NOT
 * DECORATION. `person_rls`'s WITH CHECK is `app.is_admin() OR app.is_self_person(id)` (migration 0099).
 * The approver clearing the final step is ordinarily a LINE MANAGER — neither of those — so a direct
 * update is refused by Postgres and takes the whole approval down with it. A test that approves as an
 * HR admin would never have noticed; test/marriage-leave.test.ts approves as a manager on purpose.
 *
 * "Only if it is still 'single' at that moment" is enforced INSIDE the statement (`WHERE marital_status
 * = 'single'`), not by a read-then-write in this process, so two concurrent approvals cannot both see
 * 'single' and both claim to have changed it.
 *
 * The audit entry is the SAME mechanism the profile-change approval already writes — `appendEvent`, a
 * `person.updated` event on the person aggregate — with `via` naming this cause. It is therefore read by
 * the existing audit trail (core/read.ts auditEvents) with no new reader, and it sits beside the
 * `via:'profile-change'` and `via:'admin-set'` entries for the same column rather than in a second
 * history nobody opens.
 */
async function applyMarriageLeaveMaritalStatusTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    lt: { role?: string | null; code?: string | null } | null | undefined;
    requestId: string;
    employmentId: string;
    deciderEmploymentId?: string | null;
  },
): Promise<void> {
  if (!leaveTypeIs(p.lt, 'marriage')) return;
  const outcome = await callMaritalStatusWriter(tx, 'set_married', p.requestId);
  if (outcome !== 'changed') return; // already married / divorced / not recorded — nothing was touched
  const personId = await personIdForEmployment(tx, p.employmentId);
  if (!personId) return;
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'person',
    aggregateId: personId,
    eventType: 'person.updated',
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    // Single line: test/event-payload-pii-guard.test.ts scans the remainder of the `payload:` line only.
    payload: { via: 'marriage-leave', fields: ['maritalStatus'], before: { maritalStatus: 'single' }, after: { maritalStatus: 'married' }, leaveRequestId: p.requestId, deciderEmploymentId: p.deciderEmploymentId ?? null },
  });
}

/**
 * Rule 4 — cancelling or revoking an approved Marriage Leave puts the status back to 'single', AND ONLY
 * IF THAT APPLICATION IS WHAT CHANGED IT.
 *
 * The cause is PERSISTED (person.marital_status_source_request_id, migration 0485), never inferred.
 * Every other writer of the column NULLs the pointer, so a status a human set by hand carries no
 * pointer and this function cannot touch it — the guarantee is structural. The function also refuses
 * while any row of the application is still approved, so giving back one day of a three-day marriage
 * leave does not un-marry anybody. Same transaction, same RLS reasoning as rule 3.
 *
 * Call it AFTER the status flip: the "is any of it still approved" test reads the rows as they now are.
 */
async function revertMarriageLeaveMaritalStatusTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    lt: { role?: string | null; code?: string | null } | null | undefined;
    requestId: string;
    employmentId: string;
    actorEmploymentId?: string | null;
  },
): Promise<void> {
  if (!leaveTypeIs(p.lt, 'marriage')) return;
  const outcome = await callMaritalStatusWriter(tx, 'revert_single', p.requestId);
  if (outcome !== 'changed') return;
  const personId = await personIdForEmployment(tx, p.employmentId);
  if (!personId) return;
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'person',
    aggregateId: personId,
    eventType: 'person.updated',
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: { via: 'marriage-leave-reversal', fields: ['maritalStatus'], before: { maritalStatus: 'married' }, after: { maritalStatus: 'single' }, leaveRequestId: p.requestId, deciderEmploymentId: p.actorEmploymentId ?? null },
  });
}

/** Round to 2 dp (mirrors the rest of the leave math). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure AL→UPL split resolver. Given the Annual balance and the span counted in Annual's own
 * (working-days) unit, cover as much as the balance allows from Annual and take the remainder as Unpaid.
 *   alCovered   = max(0, min(alBalance, alWorkingDays))
 *   alShortfall = round2(alWorkingDays − alCovered)  (the days that fall to Unpaid)
 * No DB, unit-testable. A negative balance yields alCovered 0 (everything to Unpaid).
 */
export function resolveEmergencyCascade(
  alBalance: number,
  alWorkingDays: number,
): { alCovered: number; alShortfall: number } {
  const alCovered = round2(Math.max(0, Math.min(alBalance, alWorkingDays)));
  const alShortfall = round2(alWorkingDays - alCovered);
  return { alCovered, alShortfall };
}

/** Inclusive whole-day count between two ISO dates (Slice 0 — no public-holiday logic yet). */
function dayCount(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  return Math.floor((e - s) / 86_400_000) + 1;
}

function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** True when `date` is a working day (Full OR Half) for the given ISO working-day roster (1=Mon … 7=Sun) and
 *  is not a holiday. Resolves rest days from the SAME source the attendance engine uses (audit H#3), never a
 *  hardcoded Sat/Sun. List/membership semantics only — for the DEDUCTED AMOUNT on a date use dayWeight. */
export function isWorkingDay(date: string, workingDaysIso: number[], holidays: Set<string>): boolean {
  return workingDaysIso.includes(isoWeekday(date)) && !holidays.has(date);
}

/** Working days in [start, end]: counts only days on the employee's configured working-day roster (ISO
 *  weekdays, default Mon–Fri, Full ∪ Half) that are not holidays. List/membership semantics — for the
 *  WEIGHTED (fractional half-day) total use workingDaysWeighted. */
export function workingDays(start: string, end: string, holidays: Set<string>, workingDaysIso: number[]): number {
  let n = 0;
  for (const d of eachDate(start, end)) {
    if (isWorkingDay(d, workingDaysIso, holidays)) n++;
  }
  return n;
}

/** The company's configured working-day roster for an employment (ISO weekday array, 1=Mon … 7=Sun),
 *  resolved from attendance_policy.workingDays — the SAME source core/attendance.ts uses. Falls back to the
 *  Mon–Fri default when no policy row exists, so existing single-company behaviour is unchanged (audit H#3).
 *  Kept as a thin wrapper over resolveSchedule for callers that only need list/membership semantics
 *  (Full ∪ Half, no weighting). */
export async function resolveWorkingDaysIso(tx: Tx, employmentId: string): Promise<number[]> {
  const sched = await resolveSchedule(tx, employmentId);
  return [...new Set([...sched.workingDaysIso, ...sched.halfDaysIso])];
}

/** Working-day membership counter for dated calendars. Half days count as a
 * working date here, as in the legacy weekday union; leave deduction weights
 * stay owned by dayWeight. Callers supply their already-resolved holiday set. */
export async function leaveWorkingDaysCounterTx(tx:Tx,employmentId:string) {
  const schedule=await resolveSchedule(tx,employmentId);
  const weekdays=new Set([...schedule.workingDaysIso,...schedule.halfDaysIso]);
  return Object.assign((start:string,end:string,holidays:Set<string>):number => eachDate(start,end).filter(date=>{
    if(holidays.has(date))return false;
    const rotated=schedule.rotationKindOn?.(date);
    return rotated ? rotated==='full'||rotated==='half' : weekdays.has(isoWeekday(date));
  }).length,{hasWorkingDates:weekdays.size>0||!!schedule.rotationKindOn});
}

/** Feedback 31474452 (4a): one query resolving an employment's full schedule — the company's configured
 *  Full working days and Half working days. Falls back to Mon-Fri / no-half-days so existing single-company behaviour is
 *  byte-identical when no policy row or half-day marker exists (D2/back-compat).
 *  54667f1a: `halfCountsFull` comes back as the company's old Half-day deduction setting, which nothing writes any more. It is the
 *  rule of applications from before the stamp and of nothing else: weigh through scheduleForLeaveType or scheduleForRequest. */
type LeaveResolvedSchedule = { workingDaysIso: number[]; halfDaysIso: number[]; halfCountsFull: boolean;
  rotationKindOn?: (date: string) => WeekDayKind | null };
async function resolveSchedule(
  tx: Tx,
  employmentId: string,
): Promise<LeaveResolvedSchedule> {
  const [row] = await tx
    .select({
      workingDays: attendancePolicy.workingDays,
      halfWorkingDays: attendancePolicy.halfWorkingDays,
      halfCountsFull: company.leaveHalfDayFullDeduction,
      ruleId: employment.attendanceRuleId, defaultShiftId: employment.defaultShiftId,
      // Keep the legacy no-rotation path at one round trip; this tenant-scoped probe shares its read.
      hasRotations: sql<boolean>`exists(select 1 from ${attendanceRotation})`,
    })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .leftJoin(attendancePolicy, eq(attendancePolicy.companyId, employment.companyId))
    .where(eq(employment.id, employmentId))
    .limit(1);
  let rotationKindOn: LeaveResolvedSchedule['rotationKindOn'];
  if (row?.hasRotations) {
    const rotationLookup = await rotationLookupTx(tx);
    const periods = await arrangementsForEmploymentTx(tx, employmentId);
    const ids = [...new Set([...periods.map(p=>p.shiftId), ...(row.defaultShiftId?[row.defaultShiftId]:[])])];
    const shifts = ids.length ? await tx.select({id:shift.id,ruleId:shift.ruleId}).from(shift).where(inArray(shift.id,ids)) : [];
    const byShift = new Map(shifts.map(sh=>[sh.id,sh.ruleId]));
    // Only explicitly opted-in rotation dates use the new schedule. Legacy leave
    // weekdays remain unchanged; on rotation dates explicit roster and holidays win.
    const first = rotationLookup.versions.reduce((a,v)=>v.effectiveFrom<a?v.effectiveFrom:a,'9999-12-31');
    const roster = await tx.select({date:rosterAssignment.shiftDate,isRestDay:rosterAssignment.isRestDay,
      shiftId:rosterAssignment.shiftId}).from(rosterAssignment)
      .where(and(eq(rosterAssignment.employmentId,employmentId),gte(rosterAssignment.shiftDate,first)));
    const byDate = new Map(roster.map(r=>[r.date,r]));
    if(rotationLookup.versions.some(v=>row.ruleId ? v.ruleId===row.ruleId : [...byShift.values()].includes(v.ruleId))) rotationKindOn = date => {
      const period = pickArrangementOn(periods,date);
      const rotated = rotationLookup(row.ruleId ?? byShift.get(period?.shiftId ?? row.defaultShiftId ?? ''),date);
      if (!rotated) return null;
      const override = byDate.get(date);
      return override ? override.isRestDay ? 'rest' : 'full' : rotated.day.kind;
    };
  }
  return {
    rotationKindOn,
    workingDaysIso: row?.workingDays ?? DEFAULT_WORKING_DAYS_ISO,
    halfDaysIso: row?.halfWorkingDays ?? [],
    halfCountsFull: row?.halfCountsFull ?? false,
  };
}

/**
 * c3d7050f — "Allow Full-Day Deduction for Half-Day Shifts" on a leave type. It acts on a type that counts working days
 * only: a calendar-day type already deducts 1 day for every date, so its stored choice is not read.
 */
function leaveTypeCountsHalfShiftFull(
  // Both fields required, so a read that forgets the column does not compile.
  type: { counting: string | null; halfShiftFullDeduction: boolean } | null | undefined,
): boolean {
  return type?.counting === 'working_days' && type.halfShiftFullDeduction;
}

/** c3d7050f — the same schedule with the half-day-shift rule that applies: true ⇒ a half-day shift weighs 1, false ⇒ 0.5.
 *  Always a value of its own, never written back: one employment's schedule is resolved once and shared by requests of
 *  several leave types. dayWeight stays the only place a date is weighed. */
function scheduleForLeave(sched: LeaveResolvedSchedule, countsFull: boolean): LeaveResolvedSchedule {
  return countsFull === sched.halfCountsFull ? sched : { ...sched, halfCountsFull: countsFull };
}

/** c3d7050f — an application being counted NOW (submission, preview, edit). 54667f1a: the leave type's own choice decides, in
 *  every company; the company's old setting is not read here any more. */
function scheduleForLeaveType(
  sched: LeaveResolvedSchedule,
  type: Parameters<typeof leaveTypeCountsHalfShiftFull>[0],
): LeaveResolvedSchedule {
  return scheduleForLeave(sched, leaveTypeCountsHalfShiftFull(type));
}

/** c3d7050f — an application already counted: the rule stamped on it (leave_request.half_shift_full_deduction), so what is
 *  given back or shown is what was charged whatever HR changed since. No stamp (every request before migration 10850) ⇒
 *  the company's old setting, as before; it stays as it was stored (54667f1a). */
function scheduleForRequest(
  sched: LeaveResolvedSchedule,
  request: { halfShiftFullDeduction: boolean | null },
): LeaveResolvedSchedule {
  return scheduleForLeave(sched, request.halfShiftFullDeduction ?? sched.halfCountsFull);
}

/** Feedback 31474452 (4b): the leave-deduction WEIGHT of a single date — 0 for a holiday or a date on
 *  neither roster (rest day), 1 for a Full working day, and either 1.0 (toggle ON) or 0.5 (toggle OFF, the
 *  default) for a Half working day. The toggle is the schedule's `halfCountsFull`, which the caller sets for the leave
 *  being weighed (c3d7050f: scheduleForLeaveType / scheduleForRequest).
 *  No rounding — weights are exactly 0 / 0.5 / 1 so sums stay exact
 *  (rounding is only ever applied on the pre-existing hourly path). */
function dayWeight(
  date: string,
  sched: LeaveResolvedSchedule,
  holidays: Set<string>,
  // Day Type Inclusion (feedback ef6d7146): optional per-leave-type re-inclusion vector. When ABSENT
  // (undefined — every existing type / an all-off config, via normalizeDayTypeInclusion) this takes the
  // byte-identical legacy early-return path below, so nothing about today's counting changes. When present
  // it refines the working_days weighting: a public holiday counts 1 if inclusion.publicHoliday, and a
  // non-roster weekday (rest/off day) counts 1 if inclusion.restDay OR inclusion.offDay.
  inclusion?: DayTypeInclusion,
): number {
  const rotated = sched.rotationKindOn?.(date);
  if (rotated && !holidays.has(date)) {
    if (rotated === 'full') return 1;
    if (rotated === 'half') return sched.halfCountsFull ? 1 : 0.5;
    if (rotated === 'off') return inclusion?.offDay ? 1 : 0;
    return inclusion?.restDay ? 1 : 0;
  }
  if (inclusion === undefined) {
    // ── Legacy path (unchanged) — the golden-test guarantee. ──
    if (holidays.has(date)) return 0;
    const dowL = isoWeekday(date);
    if (sched.workingDaysIso.includes(dowL)) return 1;
    if (sched.halfDaysIso.includes(dowL)) return sched.halfCountsFull ? 1 : 0.5;
    return 0;
  }
  // ── Inclusion-aware refinement of working_days ──
  const dow = isoWeekday(date);
  if (holidays.has(date)) {
    // Phase A: every holiday is treated as a PUBLIC holiday for inclusion. companyHoliday/shutdownDay are
    // stored-but-inert (the public-vs-company scope split + the shutdown concept are Phase B), so a holiday
    // is re-included iff publicHoliday is on.
    return inclusion.publicHoliday ? 1 : 0;
  }
  if (sched.workingDaysIso.includes(dow)) return 1;
  if (sched.halfDaysIso.includes(dow)) return sched.halfCountsFull ? 1 : 0.5;
  // A non-roster weekday is a rest/off day. Phase A collapses restDay + offDay into this single bucket (the
  // statutory rest-vs-off weekday designation is Phase B), so it re-includes if EITHER toggle is on.
  return inclusion.restDay || inclusion.offDay ? 1 : 0;
}

/** Calendar-counted leave charges every date at one day; working-counted leave keeps the canonical
 * roster/holiday/inclusion weight. Cancellation must use the same distinction as submission. */
function countedDayWeight(
  date: string,
  counting: string | null | undefined,
  sched: LeaveResolvedSchedule,
  holidays: Set<string>,
  inclusion?: DayTypeInclusion,
): number {
  return counting === 'calendar_days' ? 1 : dayWeight(date, sched, holidays, inclusion);
}

/**
 * b19e17cd — THE ONE place a half day on the first or last date of a leave is weighed. Every date weighs its
 * countedDayWeight; each edge date of the request weighs min(0.5, that weight), so a half working day already worth 0.5
 * stays 0.5 and a date worth 0 stays 0 (submission refuses that case, D2). A request without an edge weighs
 * exactly countedDayWeight on every date, so every existing figure is unchanged. Used by submission (days,
 * per-date rows, replacement credit dates), the preview and its day rows, the edit, the partial-cancellation
 * split and the leave projection. `sched`/`holidays` may be null only for a calendar-counted type.
 */
function edgeAwareDayWeight(
  date: string,
  span: { startDate: string; endDate: string; halfDayEdge?: string | null },
  counting: string | null | undefined,
  sched: LeaveResolvedSchedule | null,
  holidays: Set<string> | null,
  inclusion?: DayTypeInclusion,
): number {
  const weight = counting === 'calendar_days' ? 1 : countedDayWeight(date, counting, sched!, holidays!, inclusion);
  return leaveHalfDayEdgeDays(span).some((half) => half.date === date) ? Math.min(0.5, weight) : weight;
}

/** The edge-aware total over a request's span: the sum of edgeAwareDayWeight, rounded like workingDaysWeighted. */
function edgeAwareSpanDays(
  span: { startDate: string; endDate: string; halfDayEdge?: string | null },
  counting: string | null | undefined,
  sched: LeaveResolvedSchedule | null,
  holidays: Set<string> | null,
  inclusion?: DayTypeInclusion,
): number {
  let total = 0;
  for (const d of eachDate(span.startDate, span.endDate)) total += edgeAwareDayWeight(d, span, counting, sched, holidays, inclusion);
  return round2(total);
}

/**
 * b19e17cd — may this application carry `halfDayEdge`? Thrown before any day is counted, by submission and edit:
 * the edge needs a full-day application over more than one date; 'first' (afternoon off) needs a leave type that allows
 * Second Half, 'last' (morning off) First Half and 'both' the two (lib/leave-durations.ts); Maternity Leave (a run of
 * whole statutory days) and the Emergency Leave decomposition (requestEmergencyLeave refuses it itself) never take one.
 * Then D2: each edge date must be a day the type counts, else LeaveHalfDayEdgeNotWorkingDayError with every one that is not.
 */
function assertLeaveHalfDayEdgeAllowed(
  lt: (LeaveDurationSource & { role?: string | null; code?: string | null }) | null | undefined,
  p: { startDate: string; endDate: string; halfDayEdge: LeaveHalfDayEdge | null },
  durationType: LeaveDurationType,
): void {
  if (p.halfDayEdge == null) return;
  if (!isLeaveHalfDayEdge(p.halfDayEdge) || durationType !== 'full_day' || !(p.startDate < p.endDate)) {
    throw new LeaveDurationNotAllowedError();
  }
  if (leaveTypeIs(lt, 'maternity')) throw new LeaveDurationNotAllowedError();
  if (!leaveHalfDayEdgeDays(p).every((half) => leaveTypeAllowsDuration(lt, half.slot))) throw new LeaveDurationNotAllowedError();
}
function assertLeaveHalfDayEdgeCounted(
  p: { startDate: string; endDate: string; halfDayEdge: LeaveHalfDayEdge | null },
  counting: string | null | undefined,
  sched: LeaveResolvedSchedule | null,
  holidays: Set<string> | null,
  inclusion?: DayTypeInclusion,
): void {
  if (counting === 'calendar_days') return;
  const failed = leaveHalfDayEdgeDays(p).filter((half) => !(countedDayWeight(half.date, counting, sched!, holidays!, inclusion) > 0));
  if (failed.length > 0) throw new LeaveHalfDayEdgeNotWorkingDayError(failed.map(({ date, edge }) => ({ date, edge })));
}

/** True when `date` carries a non-zero leave DEDUCTION weight for the given schedule/holiday set and optional
 *  inclusion vector — i.e. it is a day this leave type actually deducts. When `inclusion` is undefined this is
 *  BYTE-IDENTICAL to isWorkingDay (a Full day weighs 1, a Half day 0.5 — both > 0 — and a holiday/rest day 0),
 *  so the membership set is unchanged for every existing type. With an inclusion vector it additionally admits
 *  re-included public-holiday / rest-day dates, keeping the cancellable/per-date set in agreement with the
 *  weighted total (workingDaysWeighted) so submission, per-date, preview and cancellation never drift. */
function isDeductibleDay(
  date: string,
  sched: LeaveResolvedSchedule,
  holidays: Set<string>,
  inclusion?: DayTypeInclusion,
): boolean {
  return dayWeight(date, sched, holidays, inclusion) > 0;
}

/** Feedback 31474452 (4c): the WEIGHTED sum of dayWeight over [start, end] — the real deducted-days total for
 *  a working_days-counted span, honouring Half-day markers + the company toggle. Degrades to workingDays()
 *  exactly when there are no half-day markers (empty halfDaysIso ⇒ every date weighs 0 or 1). */
function workingDaysWeighted(
  start: string,
  end: string,
  holidays: Set<string>,
  sched: LeaveResolvedSchedule,
  // Day Type Inclusion (feedback ef6d7146): threaded straight into dayWeight — undefined ⇒ byte-identical.
  inclusion?: DayTypeInclusion,
): number {
  let total = 0;
  for (const d of eachDate(start, end)) total += dayWeight(d, sched, holidays, inclusion);
  return round2(total);
}

/** The set of holiday dates in [start, end] for an employment, resolved business-group → state →
 *  national (ADR-0055; org-based override over ADR-0038 2C). Delegates to the unified resolver so leave
 *  and the Emergency-Leave path count a working-days span the same way attendance will. */
async function resolveHolidaySet(
  tx: Tx,
  employmentId: string,
  start: string,
  end: string,
): Promise<Set<string>> {
  return holidayDatesFor(tx, { employmentId, startDate: start, endDate: end });
}

/**
 * Shared insert+event+approval-step body for a single leave_request. Both the ordinary requestLeave path
 * and the Emergency-Leave children funnel through here so the event/approval-step wiring is never
 * duplicated. The caller has already computed `days` in the type's own counting mode and run every gate.
 */
/** 60c7dca0 — the submitter columns of a new application, decided in the INSERT itself: NULL when the caller is the
 *  employee (compared by person), otherwise the caller's user and the caller's own employment (the one in the
 *  employee's company first, then a current one). No extra round trip. */
function submittedBySql(ctx: SessionContext, employmentId: string) {
  if (!ctx.userId) return {};
  const other = ctx.personId
    ? sql`exists(select 1 from employment se where se.id=${employmentId}::uuid and se.person_id<>${ctx.personId}::uuid)`
    : sql`true`;
  return {
    submittedByUserId: sql`case when ${other} then ${ctx.userId}::uuid end`,
    submittedByEmploymentId: ctx.personId
      ? sql`case when ${other} then (select me.id from employment me where me.person_id=${ctx.personId}::uuid and me.tenant_id=${ctx.tenantId}::uuid
          order by (me.company_id=(select se.company_id from employment se where se.id=${employmentId}::uuid)) desc,
            (me.terminated_on is null) desc,me.hired_on desc,me.id limit 1) end`
      : sql`null::uuid`,
  };
}

async function insertLeaveRequest(
  tx: Tx,
  ctx: SessionContext,
  v: {
    employmentId: string;
    leaveTypeId: string;
    startDate: string;
    endDate: string;
    days: number;
    durationType: LeaveDurationType;
    /** b19e17cd — the half day on the first or last date of a multi-day full-day request; null otherwise. */
    halfDayEdge?: LeaveHalfDayEdge | null;
    /** c3d7050f — the half-day-shift rule `days` was counted under, for a working-day type; null for a calendar-day one. */
    halfShiftFullDeduction: boolean | null;
    hours: number | null;
    // Hourly-leave time window (0129): the From/To window for an hourly request (HH:MM). Optional — null for
    // full_day / half_day rows and for the Emergency-Leave children (which are always full-day).
    fromTime?: string | null;
    toTime?: string | null;
    reason: string | null;
    /** f03e1456 — the listed reason (leave_reason) `reason` was taken from; null for typed text or no reason. */
    leaveReasonId?: string | null;
    employeeRemark: string | null;
    parentGroupId: string | null;
    mandatoryAfterDays: number | null;
    // Phase-B #12 (ADR-0061): set on the UNPAID child of a consented Emergency-Leave submission only.
    unpaidConsentAt?: Date | null;
    unpaidConsentBy?: string | null;
    // Allow Unpaid Leave (a7fab30b): the part of `days` the balance could not cover. Absent/0 ⇒ stored NULL
    // (fully paid), which is every request of a type that has not opted in.
    unpaidDays?: number | null;
    /** d5444f97 — a No Balance type whose days are paid: recorded as 0, not as nothing (lib/leave-recorded-days.ts). */
    paidWithoutBalance?: boolean;
    // Phase-B #13 (ADR-0062): EA s.37 maternity paid-allowance facts + per-request override. Non-null only
    // for a MATERNITY request; maternityAllowanceEvent carries the decision onto the submitted event.
    survivingChildren?: number | null;
    confinementDate?: string | null;
    allowanceEligible?: boolean | null;
    maternityAllowanceEvent?: Record<string, unknown> | null;
    // 2e1666ba Part 3 — an Event / Lifetime Quota application's event date; NULL for every other request.
    eventDate?: string | null;
    // Configurable backdated-leave restriction (0133): set only when an HR admin SUCCESSFULLY overrode the
    // limit (the request is backdated beyond the type's window but isAdmin let it through). Stamps the
    // override onto the submitted event payload for the audit trail (CLAUDE.md substrate discipline: an admin
    // bypassing a configured control must be captured). null/absent ⇒ normal in-window request; payload
    // unchanged so existing assertions stay green.
    backdatingAudit?: { daysBackdated: number; backdatingLimitDays: number | null } | null;
    // Minimum advance-notice rule (0159): set only when an HR admin SUCCESSFULLY overrode the rule (the
    // request lacks the type's required notice but isAdmin let it through). Stamps the override onto the
    // submitted event payload for the audit trail (CLAUDE.md substrate discipline: an admin bypassing a
    // configured control must be captured). null/absent ⇒ normal in-notice request; payload unchanged so
    // existing assertions stay green. Mirrors backdatingAudit above.
    // 7daac043 — `daysInAdvance` is measured in `dayType`'s unit, so the unit is stamped WITH it. Without it
    // "5" on a working-days type and "5" on a calendar-days type are the same number describing different
    // amounts of notice, and the history stops being readable the moment a tenant configures both.
    minAdvanceAudit?: {
      daysInAdvance: number;
      minAdvanceDays: number | null;
      dayType: AdvanceNoticeDayType;
    } | null;
    // Leave Year Configuration (9aa894a4): set only when an HR admin SUCCESSFULLY overrode the not-yet-open
    // gate (the request is for a future leave year that is not open, but isAdmin let it through). Stamps the
    // override onto the submitted event payload for the audit trail. null/absent ⇒ normal request; payload
    // unchanged. Mirrors backdatingAudit / minAdvanceAudit above.
    leaveYearAudit?: { targetYear: number } | null;
    // Override Leave Application (56910869): set only when an HR-configured override rule actually CHANGED
    // this application (converted it to another type, or split part of it unpaid) with the employee's
    // explicit confirmation. Stamped on the submitted event so an auditor can tell a converted application
    // from one filed directly as Emergency Leave, and from an HR-side advance-notice override. null/absent
    // ⇒ nothing extra on the payload, so every existing assertion stays green.
    overrideAudit?: LeaveOverrideAudit | null;
    resolvedApprovalChain?: Awaited<ReturnType<typeof resolveRequestApprovalChain>>;
    /** c507f512 — the earlier application this one is a resubmission of (migration 10580); null for every other one. */
    resubmittedFromId?: string | null;
  },
  includeSubmittedEventId = false,
): Promise<{ id: string; submittedEventId?: string }> {
  const [row] = await tx
    .insert(leaveRequest)
    .values({
      tenantId: ctx.tenantId,
      employmentId: v.employmentId,
      leaveTypeId: v.leaveTypeId,
      startDate: v.startDate,
      endDate: v.endDate,
      days: v.days.toFixed(2),
      durationType: v.durationType,
      halfDayEdge: v.halfDayEdge ?? null,
      halfShiftFullDeduction: v.halfShiftFullDeduction,
      hours: v.hours != null ? v.hours.toFixed(2) : null,
      // Hourly-leave time window (0129): persisted only for hourly rows; null otherwise.
      fromTime: v.fromTime ?? null,
      toTime: v.toTime ?? null,
      status: 'pending',
      reason: v.reason,
      leaveReasonId: v.leaveReasonId ?? null,
      employeeRemark: v.employeeRemark,
      parentGroupId: v.parentGroupId,
      unpaidConsentAt: v.unpaidConsentAt ?? null,
      unpaidConsentBy: v.unpaidConsentBy ?? null,
      unpaidDays: v.unpaidDays || v.paidWithoutBalance ? (v.unpaidDays ?? 0).toFixed(2) : null,
      survivingChildren: v.survivingChildren ?? null,
      confinementDate: v.confinementDate ?? null,
      allowanceEligible: v.allowanceEligible ?? null,
      eventDate: v.eventDate ?? null,
      // c507f512 — written here and never again: the database refuses a second resubmission of the same application, a
      // link to another person's or another tenant's, and any later change to the link.
      resubmittedFromId: v.resubmittedFromId ?? null,
      // 60c7dca0 — who filed it, when that is not the employee: the caller's user, and the caller's own employment
      // (in the employee's company first), both decided inside this one INSERT. Self-service leaves both NULL.
      ...submittedBySql(ctx, v.employmentId),
    })
    .returning({ id: leaveRequest.id, submittedByUserId: leaveRequest.submittedByUserId, submittedByEmploymentId: leaveRequest.submittedByEmploymentId });
  // Resolve the step snapshot before appending the event takes the tenant audit-chain lock.
  const { steps: approvalSteps, cc: approvalCc } = await prepareApprovalSteps(
    tx, ctx.tenantId, row.id, v.employmentId, v.leaveTypeId, v.days, v.resolvedApprovalChain,
  );
  // Keep the approval-step write ahead of the tenant-wide audit lock.
  if (approvalSteps.length > 0) await tx.insert(leaveApprovalStep).values(approvalSteps);
  // d2736b4c — freeze the CC people beside the steps (only when there are any: no write otherwise).
  if (approvalCc.length > 0) await tx.update(leaveRequest).set({ approvalCc }).where(eq(leaveRequest.id, row.id));
  const submittedEventId = await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-request',
    aggregateId: row.id,
    eventType: 'leave-request.submitted',
    actor: actorOf(ctx),
    subjectEmploymentId: v.employmentId,
    payload: {
      employmentId: v.employmentId,
      leaveTypeId: v.leaveTypeId,
      startDate: v.startDate,
      endDate: v.endDate,
      days: v.days,
      durationType: v.durationType,
      // b19e17cd — only present on a request with a half day on its first or last date, so every other
      // payload is byte-identical to before.
      ...(v.halfDayEdge ? { halfDayEdge: v.halfDayEdge } : {}),
      hours: v.hours,
      // Hourly-leave time window (0129): carry the From/To window onto the submitted event for the audit
      // trail / approver view. Present only for hourly rows. The decision (approve/reject) event deliberately
      // does NOT re-stamp the window — it is immutable on the row and queryable, so re-stamping is redundant.
      ...(v.fromTime ? { fromTime: v.fromTime } : {}),
      ...(v.toTime ? { toTime: v.toTime } : {}),
      mandatoryAfterDays: v.mandatoryAfterDays,
      hasRemark: !!v.employeeRemark,
      // f03e1456 — which listed reason was chosen (its id, never the text). Only present when one was, so every
      // other payload is byte-identical to before.
      ...(v.leaveReasonId ? { leaveReasonId: v.leaveReasonId } : {}),
      // 60c7dca0 — an application filed for the employee by someone else (Request on Behalf, or any other holder of
      // leave.apply_on_behalf). Absent on the employee's own application, so that payload is unchanged.
      ...(row.submittedByUserId ? { submittedOnBehalf: true, submittedByEmploymentId: row.submittedByEmploymentId } : {}),
      // c507f512 — a resubmission names the application it came from. Absent on every other application.
      ...(v.resubmittedFromId ? { resubmittedFromRequestId: v.resubmittedFromId } : {}),
      // Allow Unpaid Leave (a7fab30b): stamp the paid/unpaid split so an auditor can see what the balance
      // covered AT SUBMISSION — the balance moves afterwards, so the figure cannot be recomputed later. Only
      // present when some days are unpaid ⇒ the ordinary payload is byte-identical to before.
      ...(v.unpaidDays ? { unpaidDays: v.unpaidDays, paidDays: round2(v.days - v.unpaidDays) } : {}),
      ...(v.paidWithoutBalance ? { paidWithoutBalance: true } : {}),
      ...(v.parentGroupId ? { parentGroupId: v.parentGroupId } : {}),
      // Phase-B #13 (ADR-0062): the s.37 paid-allowance decision for the audit trail / approver view.
      ...(v.maternityAllowanceEvent ? { maternityAllowance: v.maternityAllowanceEvent } : {}),
      // Configurable backdated-leave restriction (0133): when an HR admin overrode the type's backdating
      // limit, stamp it so an auditor can see this was a backdated override (vs an in-window request). Only
      // present on the override path — the normal-path payload is byte-identical to before.
      ...(v.backdatingAudit
        ? {
            backdatedOverride: true,
            daysBackdated: v.backdatingAudit.daysBackdated,
            backdatingLimitDays: v.backdatingAudit.backdatingLimitDays,
          }
        : {}),
      // Minimum advance-notice rule (0159): when an HR admin overrode the type's required notice, stamp it so
      // an auditor can see this was a short-notice override (vs an in-notice request). Only present on the
      // override path — the normal-path payload is byte-identical to before. Mirrors backdatedOverride above.
      ...(v.minAdvanceAudit
        ? {
            advanceNoticeOverride: true,
            daysInAdvance: v.minAdvanceAudit.daysInAdvance,
            minAdvanceDays: v.minAdvanceAudit.minAdvanceDays,
            // 7daac043: the UNIT both figures above are in. Stamped always (not only for working days) so
            // an auditor never has to infer it from the leave type's CURRENT configuration, which may have
            // been changed since.
            advanceNoticeDayType: v.minAdvanceAudit.dayType,
          }
        : {}),
      // Leave Year Configuration (9aa894a4): when an HR admin applied for a future leave year that is not yet
      // open, stamp it so an auditor sees this was an override (vs a normal in-window request). Only present
      // on the override path — the normal-path payload is byte-identical to before.
      ...(v.leaveYearAudit
        ? { leaveYearNotOpenOverride: true, targetLeaveYear: v.leaveYearAudit.targetYear }
        : {}),
      // Override Leave Application (56910869) — THE AUDIT STAMP, and the reason it looks like this.
      //
      // A converted application re-stamps the SAME advanceNoticeOverride / daysInAdvance / minAdvanceDays
      // trio the HR-side override writes above, because it IS an override of that same rule and an auditor
      // querying "which applications went through despite the notice period" must find both. What tells the
      // two apart — and tells a CONVERTED application apart from one the employee filed as Emergency Leave
      // in the first place, which was the whole point — is `leaveOverrideApplied` plus the rule that fired
      // and the type it came FROM. A natively-Emergency application carries none of these keys.
      //
      // 559b2b0e — WHO DECIDED IT. `convertedBy: 'rule'` says that HR's setting converted the application and nobody was
      // asked; `overrideConsentAt` says when the submitter agreed to unpaid days. A record from before 559b2b0e has a
      // conversion with `overrideConsentAt` and no `convertedBy`: then the submitter had agreed to the conversion. Both stay
      // valid, and nothing else on the event tells them apart.
      ...(v.overrideAudit
        ? {
            leaveOverrideApplied: true,
            overrideTrigger: v.overrideAudit.trigger,
            overrideAction: v.overrideAudit.action,
            ...(v.overrideAudit.convertedBy ? { convertedBy: v.overrideAudit.convertedBy } : {}),
            ...(v.overrideAudit.consentAt ? { overrideConsentAt: v.overrideAudit.consentAt } : {}),
            ...(v.overrideAudit.fromLeaveTypeId
              ? {
                  convertedFromLeaveTypeId: v.overrideAudit.fromLeaveTypeId,
                  convertedFromLeaveTypeName: v.overrideAudit.fromLeaveTypeName,
                }
              : {}),
            ...(v.overrideAudit.trigger === 'advance_notice_not_met'
              ? {
                  advanceNoticeOverride: true,
                  daysInAdvance: v.overrideAudit.daysInAdvance,
                  minAdvanceDays: v.overrideAudit.minAdvanceDays,
                  // 7daac043: same reason as the HR-side stamp above — the unit the two figures are in.
                  ...(v.overrideAudit.dayType ? { advanceNoticeDayType: v.overrideAudit.dayType } : {}),
                }
              : {}),
            ...(v.overrideAudit.alsoSplitUnpaid ? { overrideAlsoSplitUnpaid: true } : {}),
            ...(v.overrideAudit.unpaidDays != null
              ? { overridePaidDays: v.overrideAudit.paidDays, overrideUnpaidDays: v.overrideAudit.unpaidDays }
              : {}),
          }
        : {}),
    },
  }, { returnId: includeSubmittedEventId });
  if (includeSubmittedEventId && !submittedEventId) throw new Error('leave.submitted_reference_missing');
  return { id: row.id, ...(submittedEventId ? { submittedEventId } : {}) };
}

/** requestLeave's result. `leaveRequestId` is the created request (the AL child, else the UPL child, for
 *  an EL submission). `parentGroupId` is non-null only for an Emergency-Leave submission; `children` lists
 *  every created request (one for an ordinary request; one or two for EL). */
export type RequestLeaveResult = {
  leaveRequestId: string;
  /** Present only for the bounded reviewed own-leave path. Exact canonical submitted event in
   * the supplied transaction, not an action receipt, commit acknowledgment or approval. */
  submittedEventId?: string;
  days: number;
  parentGroupId: string | null;
  children: { id: string; code: string; days: number }[];
  // Phase-B #13 (ADR-0062): set true when a MATERNITY request was submitted WITHOUT the s.37 inputs
  // (surviving-children + confinement date), so the allowance eligibility could not be confirmed. The leave
  // is still granted PAID (the conservative default), but HR is warned the paid-allowance is unconfirmed.
  maternityAllowanceWarning?: boolean;
  // Phase-B #15: NON-BLOCKING holiday-completeness warning(s) — present when the request's (state, year)
  // has fewer than the EA s.60D minimum of 11 gazetted holidays loaded, so the working-day count may be
  // wrong until HR finishes loading the state gazette. The request is still created.
  holidayWarnings?: HolidayCompletenessWarning[];
};

/**
 * Every `leave_type` column a submission needs, as ONE drizzle select shape.
 *
 * Extracted (56910869) because a submission can now read a type row TWICE: once for the type the employee
 * chose, and — when an Override Leave Application rule converts the application — once for the type it
 * becomes. Two hand-copied column lists is how the converted application ends up judged by a different set
 * of rules than the original would have been (the same failure `leaveTypeRuleColumns` exists to prevent one
 * layer down). One list, both reads.
 */
const leaveTypeRequestColumns = {
  id: leaveType.id,
  code: leaveType.code,
  // dea9ee30 — Daily Accrual on a schedule: days may be waiting to be added (daysNotAddedTx). Null for every other type.
  dailySchedule: dailyLeaveScheduleSql,
  // 65f466e2 — selected on every request path because the special-treatment gates below (Emergency's
  // advance-notice exemption, the balance-source guards, the conversion) now ask the ROLE, not the code.
  // Omitting it here would make every one of those gates read `undefined` and silently fall back to the
  // code comparison that was already dead on this tenant.
  role: leaveType.role,
  name: leaveType.name,
  // 559b2b0e — a refusal after a conversion names the leave type it was converted into, in the reader's language.
  i18n: leaveType.i18n,
  paid: leaveType.paid,
  archivedAt: leaveType.archivedAt,
  counting: leaveType.counting,
  eligibility: leaveType.eligibility,
  // Probation eligibility (d6bdbd55): merged into the eligibility object below so the probation gate
  // rides the same assertEligible check as gender/marital/min-service.
  probationEligibility: leaveType.probationEligibility,
  // b3a88b4c — "Follow RL Credit": the eligibility above is then not asked (followingReplacementLeaveAllowedTx).
  followReplacementCredit: leaveType.followReplacementCredit,
  // Day Type Inclusion (feedback ef6d7146): the re-inclusion vector — threaded into the working_days
  // counting below so the deducted `days` honours which day types this type counts.
  dayTypeInclusion: leaveType.dayTypeInclusion,
  // c3d7050f — whether a half-day shift costs a full day of this type.
  halfShiftFullDeduction: leaveType.halfShiftFullDeduction,
  requiresDocument: leaveType.requiresDocument,
  allowedMimeTypes: leaveType.allowedMimeTypes,
  maxDocBytes: leaveType.maxDocBytes,
  mandatoryAfterDays: leaveType.mandatoryAfterDays,
  // df384f3d — the Reason setting (lib/leave-reason-choice.ts): Required or Optional.
  employeeRemarkRequired: leaveType.employeeRemarkRequired,
  durations: leaveType.durations,
  perDateApproval: leaveType.perDateApproval,
  backdatingLimitDays: leaveType.backdatingLimitDays,
  // Minimum advance-notice rule (0159): required days of notice before the start date.
  minAdvanceDays: leaveType.minAdvanceDays,
  // Advance Notice — calendar days or working days (7daac043, migration 0447): the UNIT that requirement is
  // read in. MUST be selected here or every request path reads `undefined`, resolveAdvanceNoticeDayType
  // falls back to calendar days, and a type configured for working days would be silently judged on the
  // wall calendar — the rule would look configured and do nothing.
  minAdvanceDayType: leaveType.minAdvanceDayType,
  // Custom validation messages (custom-messages migration): the admin-authored override map, keyed by
  // rule config field. Passed through the typed error so the localizer shows it verbatim.
  customMessages: leaveType.customMessages,
  // Duplicate Leave Application Restriction (d5e51c34): the same-date double-booking policy, enforced
  // below AFTER the AM/PM slot-clash guard. null ⇒ 'allow' (no extra check).
  duplicateApplicationPolicy: leaveType.duplicateApplicationPolicy,
  // Configurable Negative Leave Balance Validation (0ef0defd): false ⇒ reject a submit that would take
  // the balance negative (enforced below, after `days` is known); true ⇒ skip the submit-time check.
  allowNegativeBalance: leaveType.allowNegativeBalance,
  maxConsecutiveDays: leaveType.maxConsecutiveDays,
  maxConsecutiveUnit: leaveType.maxConsecutiveUnit,
  // 0a9934e0 stage 1 — Minimum days per application (NULL ⇒ no minimum), checked once `days` is known. 54667f1a: it also
  // decides which durations the type allows, with `durations` above (lib/leave-durations.ts).
  minDaysPerApplication: leaveType.minDaysPerApplication,
  maxDaysPerLeaveYear: leaveType.maxDaysPerLeaveYear,
  maxDaysPeriod: leaveType.maxDaysPeriod,
  yearCycleOverride: leaveType.yearCycleOverride,
  // 2e1666ba Part 3 — the Event / Lifetime Quota a type on the 'event' cycle is measured against (NULL otherwise).
  eventDaysPerEvent: leaveType.eventDaysPerEvent,
  eventMaxEvents: leaveType.eventMaxEvents,
  eventMaxTotalDays: leaveType.eventMaxTotalDays,
  maxNegativeBalance: leaveType.maxNegativeBalance,
  // Balance Deduction Source (cdf9ca48) / Allow Unpaid Leave (a7fab30b): the two settings that decide
  // WHICH balance this application is measured against and what happens to the part it cannot cover.
  // Both are read here and used together below — see the balance guard.
  balanceSourceTypeId: leaveType.balanceSourceTypeId,
  allowUnpaidLeave: leaveType.allowUnpaidLeave,
  // ea12f4c1 — No Balance: no balance is asked and every day charged is unpaid (leaveTypeHasNoBalance).
  entitlementType: leaveType.entitlementType,
  // Override Leave Application (56910869): what HR has configured to happen when one of the rules above is
  // not met. NULL / empty ⇒ nothing at all changes — the refusals below stand exactly as they do today.
  overrideRules: leaveType.overrideRules,
} as const;
const leaveTypeRequestRows = (tx: Tx, where: SQL | undefined) =>
  tx.select(leaveTypeRequestColumns).from(leaveType).where(where).orderBy(leaveType.id).limit(1);
type LeaveTypeRequestRow = Awaited<ReturnType<typeof leaveTypeRequestRows>>[number];
async function readLeaveTypeForRequestTx(tx: Tx, where: SQL | undefined): Promise<LeaveTypeRequestRow | undefined> {
  return (await leaveTypeRequestRows(tx, where))[0];
}

/**
 * What an applied Override rule stamps on the submitted event (56910869).
 *
 * WHY IT EXISTS AT ALL: the HR-side advance-notice override already writes `advanceNoticeOverride` +
 * `daysInAdvance` + `minAdvanceDays` onto the submitted event, and without an equivalent here an auditor
 * looking at a converted application could not tell it from one the employee filed as Emergency Leave in
 * the first place. So a conversion stamps that SAME trio (an override of the same rule is an override of
 * the same rule) PLUS the fields that say a configured rule did it rather than HR acting on their behalf: which rule
 * fired, which type the application came FROM, and (559b2b0e) `convertedBy: 'rule'`.
 */
type LeaveOverrideAudit = {
  trigger: LeaveOverrideTrigger;
  action: LeaveOverrideAction;
  /** The type the employee originally applied for (absent for a rule that does not convert). */
  fromLeaveTypeId?: string;
  fromLeaveTypeName?: string;
  /** Advance-notice trigger — the same pair the HR override stamps, plus (7daac043) the unit
   *  `daysInAdvance` is measured in, without which the figure is ambiguous. */
  daysInAdvance?: number;
  minAdvanceDays?: number | null;
  dayType?: AdvanceNoticeDayType;
  /** Insufficient-balance trigger — the split as it was measured at submission. */
  paidDays?: number;
  unpaidDays?: number;
  /** Set when a SECOND rule also fired on the same application: the notice-period conversion is the
   *  headline (`trigger`/`action` name it) and the balance split rode along on the converted application.
   *  Both facts are kept because either one alone misdescribes the application. */
  alsoSplitUnpaid?: boolean;
  /** When the submitter agreed to the unpaid days. The confirmation is the record that protects both sides. Absent on a
   *  conversion, which nobody is asked about. */
  consentAt?: string;
  /** 559b2b0e — set on a conversion: HR's setting decided it. */
  convertedBy?: 'rule';
};

// ── Apply-on-behalf permission (5206539f) ────────────────────────────────────────────────────────────
/**
 * Does this caller hold `leave.apply_on_behalf` — the named permission to submit leave for an employee who
 * is not them? Company-scoped override rows win over tenant-wide rows, which win over the code defaults in
 * lib/payroll-permissions.ts (hr_admin + super_admin, and nobody else, on the day this ships).
 *
 * WHAT IT REPLACES. Nothing checked this before. The Leave screen offered an Employee selector to anyone
 * with a direct report, and the submission accepted whatever employmentId the form posted, so "does anyone
 * report to you" was the de-facto permission — an accident of the org chart, and one that RLS could never
 * fence because RLS here is SYMMETRIC: a manager can legitimately SEE a subordinate's employment, which
 * makes the write pass every policy on the table.
 *
 * Read inside the caller's own tx: the grant table is tenant-readable under RLS.
 */
async function resolveApplyOnBehalfTx(tx: Tx, ctx: SessionContext, companyId: string | null): Promise<boolean> {
  const rows = await tx
    .select({
      role: payrollPermissionGrant.role,
      allowed: payrollPermissionGrant.allowed,
      companyId: payrollPermissionGrant.companyId,
    })
    .from(payrollPermissionGrant)
    .where(
      and(
        eq(payrollPermissionGrant.tenantId, ctx.tenantId),
        eq(payrollPermissionGrant.permissionKey, 'leave.apply_on_behalf'),
        companyId
          ? or(isNull(payrollPermissionGrant.companyId), eq(payrollPermissionGrant.companyId, companyId))
          : isNull(payrollPermissionGrant.companyId),
      ),
    );
  return decidePayrollPermission({
    key: 'leave.apply_on_behalf',
    // Delegated grants count exactly as directly-assigned roles do, mirroring core/payroll.ts's callerRolesOf.
    callerRoles: [...(ctx.roles ?? []), ...(ctx.grants ?? []).map((g) => g.role)],
    overrides: rows.map((r) => ({ role: r.role, allowed: r.allowed, companyScoped: r.companyId != null })),
  });
}

/**
 * The SAME question, asked by the screen (app/leave/page.tsx) so the Employee selector is rendered only for
 * a holder. Exported deliberately: the selector's visibility and the submission's refusal must be one
 * decision resolved in one place, or they drift the moment either side is edited. Hiding the selector is
 * the courtesy; the throw inside requestLeave below is the control.
 *
 * `companyId` narrows to a company-scoped override when the caller's own company is known.
 */
export function canApplyLeaveOnBehalf(ctx: SessionContext, companyId?: string | null): Promise<boolean> {
  return withTenant(ctx, (tx) => resolveApplyOnBehalfTx(tx, ctx, companyId ?? null));
}

/** Canonical stored remark for leave submission. Review consumers must not promise different text. */
export function normalizeLeaveEmployeeRemark(value: string | undefined): string | null {
  return value?.trim() || null;
}

/** The notice an application gives, in the leave type's own unit, with the schedule when the working-days unit read one
 *  (see the guards at the gate in requestLeave: the calendar unit and a backdated start read nothing). */
async function resolveNoticeGivenTx(tx: Tx, p: {
  employmentId: string; startDate: string; today: string; minAdvance: number | null; dayType: AdvanceNoticeDayType;
}): Promise<{ given: number; schedule: LeaveResolvedSchedule | undefined }> {
  if (p.minAdvance == null || p.dayType !== 'working_days' || p.startDate <= p.today) {
    return { given: noticeDaysGiven(p.today, p.startDate, p.dayType), schedule: undefined };
  }
  // The SAME sources the deduction engine uses — attendance_policy.working_days (Full ∪ Half) and the
  // business-group → state → national holiday resolution — so "working day" means one thing in this product, not two.
  const schedule = await resolveSchedule(tx, p.employmentId);
  const roster = [...new Set([...schedule.workingDaysIso, ...schedule.halfDaysIso])];
  const holidays = await resolveHolidaySet(tx, p.employmentId, p.today, p.startDate);
  return { given: noticeDaysGiven(p.today, p.startDate, p.dayType, roster, holidays, schedule.rotationKindOn), schedule };
}

/**
 * The leave type such a rule converts an application into, or undefined when it is not active (`submittedLeaveTypeTx` below
 * then says that the application cannot be submitted).
 *
 * 65f466e2 — THE TARGET IS CONFIGURATION, NOT A CODE THE SOFTWARE ASSUMES. This used to look up `code = 'EMERGENCY'`
 * unconditionally. Production's Emergency Leave type is coded `EL`, so the query returned nothing and every employee who
 * agreed to the conversion was refused before any entitlement was consulted. The reporter read that refusal as "it is
 * demanding an Emergency Leave entitlement"; it never got that far.
 *
 * THREE STEPS, IN THIS ORDER — and step 2 is what fixed production on deploy day:
 *   1. the target HR chose on the rule. If it has since been archived we do NOT silently fall through to another type —
 *      converting into something the tenant did not pick would be worse than refusing;
 *   2. failing that, the type whose ROLE is 'emergency' — 0387 classified production's `EL` row, so the conversion started
 *      working with NO configuration change by the tenant;
 *   3. failing that, the seeded code, which is the pre-65f466e2 behaviour for an unclassified tenant and must stay
 *      reachable so nothing changes underneath them.
 * Ordered by id so a tenant carrying two candidate rows resolves deterministically rather than by whatever the planner
 * happened to return first (0387 raises a WARNING if it finds such a pair).
 */
async function noticeConversionTargetTx(tx: Tx, rule: { targetLeaveTypeId?: string | null }): Promise<LeaveTypeRequestRow | undefined> {
  const find = (where: SQL) => readLeaveTypeForRequestTx(tx, and(where, isNull(leaveType.archivedAt)));
  if (rule.targetLeaveTypeId) return find(eq(leaveType.id, rule.targetLeaveTypeId));
  return (await find(eq(leaveType.role, 'emergency'))) ?? (await find(eq(leaveType.code, EMERGENCY_LEAVE_CODE)));
}

type NoticeGiven = Awaited<ReturnType<typeof resolveNoticeGivenTx>> & {
  minAdvance: number | null;
  dayType: AdvanceNoticeDayType;
  /** Fewer days than the leave type asks for. Exactly that many is enough. */
  lacks: boolean;
};
/** The notice an application gives, measured against the minimum of the leave type it was made for. */
async function noticeForTypeTx(
  tx: Tx,
  lt: { minAdvanceDays: number | null; minAdvanceDayType: string | null } | undefined,
  p: { employmentId: string; startDate: string; today: string },
): Promise<NoticeGiven> {
  const minAdvance = lt?.minAdvanceDays ?? null;
  const dayType = resolveAdvanceNoticeDayType(lt?.minAdvanceDayType);
  const notice = await resolveNoticeGivenTx(tx, { employmentId: p.employmentId, startDate: p.startDate, today: p.today, minAdvance, dayType });
  return { ...notice, minAdvance, dayType, lacks: minAdvance != null && notice.given < minAdvance };
}

/**
 * 559b2b0e — THE LEAVE TYPE AN APPLICATION IS SUBMITTED AS, decided in this one place for the submission, the preview, the
 * approvers shown beforehand and an application opened again; the phone and the assistant go through those. With HR's setting
 * "When the minimum advance notice is not met, submit as Emergency Leave" on, an application with too little notice (a past
 * start date included) is submitted as Emergency Leave whoever sends it: the employee, their HR or an administrator.
 *
 * ASK IT FIRST. Eligibility, balance, documents, durations, the reason and the approval all belong to the type the application
 * is submitted AS, so a caller reads none of them before this, and judges the notice of a converted application no further.
 *
 * `conversion` null: the application stays what was chosen. The setting is off, no converting rule applies, or the notice is
 * enough; the ordinary notice refusal, and an administrator's pass from it, are then the caller's. `notice` is what was
 * measured, null when nothing had to be (no statement was made).
 * `conversion.target` null: the setting is on and the type it leads to is not active. The application cannot be submitted, by
 * anybody (LeaveNoticeConversionUnavailableError); a form says so with the notice it measured.
 */
async function submittedLeaveTypeTx(
  tx: Tx,
  chosen: Pick<LeaveTypeRequestRow, 'id' | 'code' | 'role' | 'overrideRules' | 'minAdvanceDays' | 'minAdvanceDayType'>,
  p: { employmentId: string; startDate: string; today: string },
): Promise<{ notice: NoticeGiven | null; conversion: { target: LeaveTypeRequestRow | null; notice: NoticeGiven } | null }> {
  const rule = chosen.minAdvanceDays == null ? null : noticeConversionRule(chosen, chosen.id);
  if (!rule) return { notice: null, conversion: null };
  const notice = await noticeForTypeTx(tx, chosen, p);
  return { notice, conversion: notice.lacks ? { target: (await noticeConversionTargetTx(tx, rule)) ?? null, notice } : null };
}

/** 559b2b0e — what a refused application had been converted into, by the refusal. The reader is then told that it would be
 *  submitted as that leave type, and why that one cannot be used (app/me/actions.ts localizeLeaveError, the mobile route).
 *  Kept beside the error, so no refusal class changes. */
const refusedAsType = new WeakMap<Error, { id: string; name: string; i18n: LeaveTypeRequestRow['i18n'] }>();
export function leaveTypeOfRefusal(error: unknown) {
  return error instanceof Error ? (refusedAsType.get(error) ?? null) : null;
}

/**
 * c507f512 — why a leave starting on this date would be refused today for WHEN it starts: too long ago, too little
 * notice, or a leave year after this one; null when none of them applies. The refusals requestLeave throws, from the
 * same helpers and in its order, for a form that opens on dates chosen some time ago. Advisory: requestLeave decides.
 * An application that HR's setting submits as Emergency Leave is judged as Emergency Leave (559b2b0e): too little notice is then
 * no refusal, unless there is no active Emergency Leave to submit it as, which stops an administrator too. None of the three
 * dates binds an HR administrator, exactly as at submission.
 */
export async function leaveStartDateRefusalTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; leaveTypeId: string; startDate: string; today: string },
): Promise<LeaveBackdatingNotAllowedError | LeaveAdvanceNoticeRequiredError | LeaveYearNotOpenError | null> {
  const chosen = await readLeaveTypeForRequestTx(tx, eq(leaveType.id, p.leaveTypeId));
  if (!chosen) return null;
  const { notice, conversion } = await submittedLeaveTypeTx(tx, chosen, p);
  if (conversion && !conversion.target) return new LeaveNoticeConversionUnavailableError(conversion.notice.minAdvance!, chosen.name, conversion.notice.dayType);
  const lt = conversion?.target ?? chosen;
  if (isAdmin(ctx) || (leaveTypeIs(lt, 'emergency') && lt.balanceSourceTypeId == null)) return null;
  const limit = lt.backdatingLimitDays ?? null;
  if (exceedsBackdatingLimit(p.startDate, p.today, limit)) return new LeaveBackdatingNotAllowedError(limit!, lt.name, undefined);
  if (!conversion) {
    const { lacks, minAdvance, dayType } = notice ?? await noticeForTypeTx(tx, lt, p);
    if (lacks) return new LeaveAdvanceNoticeRequiredError(minAdvance!, lt.name, undefined, dayType);
  }
  const year = Number(p.startDate.slice(0, 4));
  return year > Number(p.today.slice(0, 4)) ? new LeaveYearNotOpenError(year) : null;
}

/** Server-owned precondition for the bounded own-leave submission. Never take these values from a
 * confirmation POST. This is not a lock, an authorization grant, or an action/consent receipt. */
export type ReviewedOwnLeaveEffect = Readonly<{
  employmentId: string;
  companyId: string;
  leaveTypeId: string;
  date: string;
  days: number;
  /** Private source estimate, including pending reservations, even when hidden in ESS. */
  availableBalance: number;
  /** Exact canonical warnings shown at review, including an explicitly empty list. */
  holidayWarnings: readonly Readonly<HolidayCompletenessWarning>[];
}>;
export class LeaveReviewedEffectError extends Error {
  constructor(readonly reason: 'changed' | 'unsupported') {
    super(`leave.reviewed_effect:${reason}`);
    this.name = 'LeaveReviewedEffectError';
  }
}

/**
 * c507f512 — set only by core/leave-resubmission.ts, which has already proved whose application it is and that it may be
 * resubmitted. A separate argument rather than one more field of the application, so no form, tool or phone request can
 * send it. Every rule below runs as it does for any other application; this adds a link, and the attachment to copy.
 */
export type LeaveResubmissionOf = Readonly<{
  resubmittedFromId: string;
  /** The earlier application's attachment, when the employee keeps it: its row, never its contents. */
  keptAttachment?: Readonly<{ id: string; mimeType: string; sizeBytes: number }>;
}>;

export async function requestLeave(
  ctx: SessionContext,
  p: {
    employmentId: string;
    leaveTypeId: string;
    startDate: string;
    endDate: string;
    reason?: string;
    /** f03e1456 — a reason picked from Leave Settings > Leave Reasons. When given it wins over `reason`: it must be an
     *  active reason the leave type offers at submit, and its current name is recorded (resolveLeaveReasonForApplicationTx). */
    leaveReasonId?: string;
    /** f03e1456 — the caller's form offers the list, so typed `reason` text is refused while the tenant has an active
     *  reason. The web forms set it; the mobile app, importers and the assistant do not. */
    listedReasonOnly?: boolean;
    document?: { fileName: string; mimeType: string; content: Buffer }; // atomic native attachment
    hasDocument?: boolean; // 2A-2: asserts a supporting document accompanies this request
    employeeRemark?: string; // df384f3d: optional; it meets a Required reason only for callers without the list
    durationType?: LeaveDurationType; // ADR-0048: defaults to 'full_day'
    /** b19e17cd — a half day on the first date ('first', afternoon off), the last date ('last', morning off) or
     *  'both' of a multi-day full-day application. Absent/null ⇒ today's behaviour. */
    halfDayEdge?: LeaveHalfDayEdge | null;
    hours?: number; // ADR-0048: legacy/importer hourly figure — used only when fromTime/toTime are absent
    // Hourly-leave time window (0129): when durationType==='hourly' these are MANDATORY; `hours` is derived
    // from (toTime - fromTime). The raw `hours` path above is the back-compat fallback for importer/legacy
    // callers that don't supply a window.
    fromTime?: string;
    toTime?: string;
    // Phase-B #12 (ADR-0061) — Emergency-Leave only:
    reasonCategory?: EmergencyReasonCategory; // 'illness' routes through paid SICK first
    unpaidConsent?: boolean; // the employee's acknowledgement of the unpaid days (gates UNPAID children)
    // Phase-B #13 (ADR-0062) — MATERNITY only: the s.37 paid-allowance facts at confinement. When both are
    // supplied the per-request allowance eligibility is computed and OVERRIDES the leave-type paid default
    // (withheld ⇒ leave granted UNPAID). When absent the leave stays paid + a maternityAllowanceWarning fires.
    survivingChildren?: number;
    confinementDate?: string;
    // 2e1666ba Part 3 — the date of the event (the wedding, the bereavement) an Event / Lifetime Quota application
    // is for. Required for such a type, ignored (stored NULL) for every other type.
    eventDate?: string;
    // Configurable backdated-leave restriction (0133): the tenant-local "today" (ISO yyyy-mm-dd) against
    // which the backdating window is judged. The action layer computes it in Asia/Kuala_Lumpur and passes it
    // in; core defaults to todayInKualaLumpur() so importer/legacy callers still work.
    today?: string;
    // Override Leave Application (56910869): the submitter's EXPLICIT agreement to the unpaid days a balance rule
    // would take, as its `trigger:action` token (leaveOverrideConsentToken). Absent ⇒ no consent, and that rule
    // throws LeaveOverrideConsentRequiredError BEFORE anything is persisted. A conversion to Emergency Leave asks
    // nothing (559b2b0e): its token changes nothing, sent or not.
    overrideConsent?: string | readonly string[];
  },
  existingTx?: Tx,
  /** Additional refusal-only precondition. The enclosing command still owns concurrency control,
   * live authority/dependency checks, consent and atomic lifecycle/receipt persistence. */
  reviewedOwnLeave?: ReviewedOwnLeaveEffect,
  resubmission?: LeaveResubmissionOf,
): Promise<RequestLeaveResult> {
  // The link and the copied attachment belong to the transaction that proved the earlier application.
  if (resubmission && !existingTx) throw new LeaveDependencyUnavailable();
  p = { ...p,
    overrideConsent: Array.isArray(p.overrideConsent) ? p.overrideConsent.slice() : p.overrideConsent,
    ...(p.document ? { document: { ...p.document } } : {}) };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  if (reviewedOwnLeave) {
    if (!Array.isArray(reviewedOwnLeave.holidayWarnings)) throw new LeaveReviewedEffectError('unsupported');
    // Capture the server-owned inputs before any await; a caller retaining its object cannot change
    // the expectation or nominal request while this submission is reading source facts.
    reviewedOwnLeave = { ...reviewedOwnLeave,
      holidayWarnings: reviewedOwnLeave.holidayWarnings.map(warning => ({ ...warning })) };
    p = { ...p };
    // Keep subject checks, HR-override decisions and written tenant/actor bound to the same
    // supplied identity even if its caller mutates retained carriers during a database await.
    // This captures inputs only; the enclosing command still owns the live principal proof.
    ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
    if (!existingTx || !ctx.userId || !Number.isFinite(reviewedOwnLeave.days) || reviewedOwnLeave.days <= 0
      || !Number.isFinite(reviewedOwnLeave.availableBalance) || reviewedOwnLeave.availableBalance < reviewedOwnLeave.days
      || (p.durationType ?? 'full_day') !== 'full_day' || p.halfDayEdge != null || p.document !== undefined || p.hasDocument !== undefined
      || p.hours !== undefined || p.fromTime !== undefined || p.toTime !== undefined || p.reasonCategory !== undefined
      || p.unpaidConsent !== undefined || p.overrideConsent !== undefined || p.survivingChildren !== undefined
      || p.confinementDate !== undefined || p.eventDate !== undefined) throw new LeaveReviewedEffectError('unsupported');
    if (p.employmentId !== reviewedOwnLeave.employmentId || p.leaveTypeId !== reviewedOwnLeave.leaveTypeId
      || p.startDate !== reviewedOwnLeave.date || p.endDate !== reviewedOwnLeave.date)
      throw new LeaveReviewedEffectError('changed');
  }
  const retryWithExclusiveAccess = new Error();
  let convertedInto: LeaveTypeRequestRow | null = null;
  const submit = async (tx: Tx, sharedAccess = false) => {
    // Rights first, then shared source configuration. An unauthorized subject is refused by the
    // original gate before acquiring any employment lock or reading leave policy/balance facts.
    // Applying leave only needs configuration stable. The employment lock below serialises the balance,
    // duplicate and borrowing checks, so both courses share the Access lock and wait for short holders.
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
    if (p.document || resubmission?.keptAttachment) p = { ...p, hasDocument: true };
    // ── On-behalf gate (5206539f) — THE FIRST THING THIS FUNCTION DOES, and deliberately ────────────────
    // Submitting leave for an employment that is not the caller's own requires `leave.apply_on_behalf`.
    //
    // ENFORCED HERE RATHER THAN IN THE ACTION, because the action is only one door: requestLeaveAction
    // passed the posted employmentId straight through, and any future caller (an importer, a chatbot, a
    // second screen) would have inherited the same hole. Mirrors requestLeaveCancellation's §6(1)
    // subject-only check, which is enforced in code for the same reason: RLS here is SYMMETRIC — a manager
    // may legitimately SEE a subordinate's employment, so every row policy passes and the write is allowed.
    // Hiding the Employee selector (app/leave/page.tsx) is the courtesy; this throw is the control.
    //
    // ABOVE the Emergency-Leave short-circuit below, which returns into a whole separate submission path,
    // and above every other gate: nothing is read or written on behalf of someone the caller may not act for.
    const readSubject = () => tx
      .select({ personId: employment.personId, companyId: employment.companyId,
        hiredOn: employment.hiredOn, terminatedOn: employment.terminatedOn,
        resignationDate: employment.resignationDate, lastWorkingDate: employment.lastWorkingDate,
        blacklistedAt: employment.blacklistedAt })
      .from(employment)
      .where(and(eq(employment.id, p.employmentId), sharedAccess
        ? sql`app.principal_snapshot_current() and app.is_self_person(${employment.personId})`
        : undefined))
      .limit(1);
    const [subject] = await readSubject();
    // Self is decided by PERSON, not by employment id: one person can hold several employments (multi-company
    // groups), and all of them are still their own leave. A caller with no personId (a service/admin context
    // not tied to an employee) can never satisfy this, and falls to the permission below — which is where an
    // HR administrator has always passed.
    const isSelfSubject = ctx.personId != null && subject?.personId != null && ctx.personId === subject.personId;
    if (sharedAccess && !isSelfSubject) throw retryWithExclusiveAccess;
    if (reviewedOwnLeave) {
      const currentDate = todayInKualaLumpur();
      if (!isSelfSubject || !subject || subject.companyId !== reviewedOwnLeave.companyId
        || subject.hiredOn > currentDate || isEmploymentEnded(subject, currentDate)
        || isEmploymentEnded(subject, p.startDate)) throw new LeaveReviewedEffectError('changed');
    }
    // AN EMPLOYMENT THE CALLER CANNOT SEE IS REFUSED HERE, not thirty gates later by a policy violation. The
    // select above runs under the caller's own RLS, so `subject` is undefined for an employment outside their
    // scope — a company-scoped hr_admin naming another company's employee, say — and for one that does not
    // exist at all. Both used to fall through: `companyId ?? null` judged the permission against tenant-wide
    // overrides only, the holder passed, and the request was costed, counted and validated before the final
    // INSERT tripped `app.can_see_employment` and threw a raw Postgres error no locale owns. Refusing now
    // makes the paragraph above true (nothing is read or written for someone the caller may not act for),
    // gives the screen the same translated sentence it gives a line manager, and stops the two outcomes
    // being distinguishable — "not visible" and "does not exist" are one answer, so this is no existence
    // oracle. Note the knock-on: `subject.companyId` below is now the REAL company, never a null stand-in,
    // so a company-scoped grant is resolved in the company the leave is actually being filed in.
    if (!isSelfSubject && !(subject && (await resolveApplyOnBehalfTx(tx, ctx, subject.companyId)))) {
      throw new LeaveOnBehalfNotAllowedError();
    }

    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, [p.employmentId]);
    const [currentSubject] = await readSubject();
    // The initial row nominated/authorized a subject; use it only if the same canonical projection
    // still holds after acquiring ownership. All selected facts are scalar/date values, fixed order.
    if (!subject || !currentSubject || JSON.stringify(subject) !== JSON.stringify(currentSubject)) {
      if (reviewedOwnLeave) throw new LeaveReviewedEffectError('changed');
      throw new LeaveDependencyUnavailable();
    }

    // Day count depends on the leave type: working-days (excl weekends + holidays) vs calendar.
    const [lt0] = await tx
      .select(leaveTypeRequestColumns)
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    // 56910869 — `lt` and `p` are REASSIGNABLE because an application with too little notice can be submitted as
    // another leave type (submittedLeaveTypeTx, just below). The conversion re-points BOTH, so every gate after it is
    // judged against the type the application actually becomes, rather than a second submission path re-implementing
    // them. Nothing else reassigns either.
    let lt = lt0;
    // Only ordinary annual applications may stay in this owned shared transaction.
    // Other policy branches restart before any effect, with the original exclusive lock.
    if (sharedAccess && (!lt || !leaveTypeIs(lt, 'annual') || !lt.paid || lt.archivedAt !== null
      || lt.requiresDocument || lt.balanceSourceTypeId !== null || lt.perDateApproval
      || normalizeLeaveOverrideRules(lt.overrideRules).some(rule => rule.enabled))) {
      throw retryWithExclusiveAccess;
    }
    if (reviewedOwnLeave && (!lt || !leaveTypeIs(lt, 'annual') || !lt.paid || lt.archivedAt !== null
      || lt.requiresDocument || lt.balanceSourceTypeId !== null)) {
      throw new LeaveReviewedEffectError('unsupported');
    }
    // a32e894e — an inactive type is offered to nobody, and neither is one deleted while the form was open. Before
    // anything is judged or written, and above the Emergency Leave split below, which writes other types' rows and would
    // never ask about this one again.
    if (!lt || lt.archivedAt != null) throw new LeaveTypeNotOfferedError(lt?.name);
    // The tenant-local (MYT) calendar day every date rule below is judged on: supplied by the action layer, defaulting to
    // todayInKualaLumpur(), so no boundary is UTC-skewed.
    const today = p.today ?? todayInKualaLumpur();
    let overrideAudit: LeaveOverrideAudit | null = null;
    // ── 559b2b0e — THE LEAVE TYPE THIS APPLICATION IS SUBMITTED AS ──────────────────────────────────────────────
    // Decided here, before the reason, the document, eligibility, the balance and the approval are read, so that every one of
    // them is judged by the final type: an application with too little notice under HR's setting is Emergency Leave from this
    // line on, whoever sends it and whatever they post. From here it takes the ordinary engine, with Emergency Leave's own
    // balance deduction source (65f466e2: Emergency is a CATEGORY, not an entitlement) or its split below; there is no second
    // path, and nothing saves it under the type that was chosen.
    const submitted = await submittedLeaveTypeTx(tx, lt, { employmentId: p.employmentId, startDate: p.startDate, today });
    if (submitted.conversion) {
      const { target, notice: given } = submitted.conversion;
      if (!target) throw new LeaveNoticeConversionUnavailableError(given.minAdvance!, lt.name, given.dayType);
      // What was reviewed was the chosen leave type; this would be another application.
      if (reviewedOwnLeave) throw new LeaveReviewedEffectError('unsupported');
      overrideAudit = {
        trigger: 'advance_notice_not_met',
        action: 'convert_to_emergency',
        convertedBy: 'rule',
        fromLeaveTypeId: lt.id,
        fromLeaveTypeName: lt.name,
        // 7daac043: the notice actually given, in the unit the rule was judged in.
        daysInAdvance: given.given,
        minAdvanceDays: given.minAdvance,
        dayType: given.dayType,
      };
      p = { ...p, leaveTypeId: target.id };
      lt = target;
      convertedInto = target;
    }
    // f03e1456, df384f3d — the reason this application records, decided once, above the Emergency-Leave split so every row the
    // submission writes carries it, and by the Reason setting of the leave type it is submitted AS (559b2b0e: a converted
    // application answers to Emergency Leave's setting and its list, not to those of the type the employee chose). A listed
    // reason is read here (active, offered by this type) and recorded by its current name; typed text is recorded as given.
    // Idempotent, so a retry with exclusive access re-resolves alike.
    {
      const decided = await resolveLeaveReasonForApplicationTx(tx, {
        leaveType: lt, leaveReasonId: p.leaveReasonId, reason: p.reason, listedOnly: p.listedReasonOnly,
      });
      p = { ...p, reason: decided.reason ?? undefined, leaveReasonId: decided.leaveReasonId ?? undefined };
    }
    if (p.document && lt) validateLeaveDocument(lt, { mimeType: p.document.mimeType, sizeBytes: p.document.content.byteLength });
    // c507f512 — a kept attachment is judged by today's file rules, as a new one is.
    if (resubmission?.keptAttachment && lt) validateLeaveDocument(lt, resubmission.keptAttachment);
    // Match the existing action's first-child attachment ownership, inside this transaction.
    const attachEmergency = async (result: RequestLeaveResult) => {
      if (p.document) await addLeaveAttachmentTx(tx, ctx, { leaveRequestId: result.leaveRequestId, ...p.document });
      return result;
    };

    // Doc-config: the mandatory-document gate moved BELOW day-counting (it now depends on `days` vs
    // mandatoryAfterDays). The eligibility gate stays here — it does not depend on `days`.

    // Eligibility gate (2A-1, #25) — fail fast before anything is created. Probation (d6bdbd55) is stored in
    // its own column; merge it into the eligibility object so the one gate covers every rule.
    const baseElig = (lt?.eligibility ?? null) as LeaveEligibility | null;
    const probation = (lt?.probationEligibility ?? null) as ProbationEligibility | null;
    const elig: LeaveEligibility | null =
      baseElig || probation ? { ...(baseElig ?? {}), ...(probation ? { probation } : {}) } : null;
    const followsCredit = await followingReplacementLeaveAllowedTx(tx, ctx, lt, p.employmentId, today);
    if (!followsCredit && elig && hasAnyEligibilityRestriction(elig)) {
      const [emp] = await tx
        .select({
          gender: person.gender,
          marital: person.maritalStatus,
          hiredOn: employment.hiredOn,
          confirmationDate: employment.confirmationDate,
          finalConfirmationDate: employment.finalConfirmationDate,
          // Organisation Assignment criteria: the eight org columns live ON employment (already the FROM root),
          // so widening this existing SELECT is sufficient — no new join, no as-of choice.
          orgDivision: employment.orgDivision,
          orgBranch: employment.orgBranch,
          orgRegion: employment.orgRegion,
          orgLine: employment.orgLine,
          orgSection: employment.orgSection,
          orgTeam: employment.orgTeam,
          orgBase: employment.orgBase,
          employmentCategory: employment.employmentCategory,
        })
        .from(employment)
        .innerJoin(person, eq(person.id, employment.personId))
        .where(eq(employment.id, p.employmentId))
        .limit(1);
      assertEligible(elig, emp, p.startDate);
    }

    // Emergency Leave (0106): an application type only — decompose into ANNUAL + UNPAID children over the
    // same dates before the normal single-request path. No EMERGENCY row is ever persisted.
    //
    // Balance Deduction Source (cdf9ca48): UNLESS an administrator has given EL an explicit balance source.
    // The reporter's whole ask is that Emergency Leave draw down Annual Leave and still appear in the leave
    // history AS Emergency Leave — which is precisely what the hardcoded decomposition cannot do, since it
    // persists ANNUAL + UNPAID rows and no EMERGENCY row at all. Offering the setting on EL and then ignoring
    // it would be the config-trap this panel already goes out of its way to avoid (see the hidden backdating /
    // advance-notice fields for EL). So: no source configured ⇒ the decomposition, byte-identical to today and
    // still the default; a source configured ⇒ EL takes the ordinary single-request path like any other type.
    // 559b2b0e — below the eligibility gate: an application is not converted into Emergency Leave for somebody Emergency Leave
    // is not open to. One chosen directly meets the same gate; the forms offer it to nobody else.
    if (leaveTypeIs(lt, 'emergency') && lt.balanceSourceTypeId == null) {
      // c507f512 — one application is resubmitted as one application, and this one would become several.
      if (resubmission) throw new LeaveResubmissionRefusedError('type_is_split');
      return attachEmergency(await requestEmergencyLeave(tx, ctx, p, overrideAudit));
    }

    // Marriage Leave (72fca31d rule 2) — one pending application at a time, and ONLY for the marriage
    // role. Immediately after the eligibility gate, at the same chokepoint and for the same reason: this
    // is the authority both apply forms submit through, so the screen and the API cannot disagree. No
    // other leave type pays for it (the check returns at once unless leaveTypeIs(lt, 'marriage')).
    await assertNoPendingMarriageLeave(tx, { lt, employmentId: p.employmentId });

    // bcf3c0ce (owner-approved plan) — NO SEPARATE CAN-APPLY GATE. The 7b11f1c1 "Employees can apply" switch left
    // the leave type screen: eligibility (the gate above, which binds HR as well) alone decides who may apply.
    // leave_type.employee_can_apply is kept in the database but no longer read.

    // Configurable backdated-leave restriction (0133). Non-HR users are blocked when the request's start date
    // (the earliest, most-backdated day of the request) is older than the type's window; HR admins (isAdmin)
    // bypass for exceptional cases (the override path).
    // It does not depend on `days`, so it fails fast like the eligibility gate. Emergency Leave already
    // returned above (it is inherently retroactive and the field is hidden for it in the admin UI).
    const limit = lt?.backdatingLimitDays ?? null;
    const backdatedOverride = isAdmin(ctx) && exceedsBackdatingLimit(p.startDate, today, limit);
    if (!isAdmin(ctx) && exceedsBackdatingLimit(p.startDate, today, limit)) {
      // Custom validation messages (custom-messages migration): pass the admin-authored override for THIS
      // rule (keyed by its config field name) through the typed error so the localizer renders it verbatim;
      // absent ⇒ the built-in localized default. A future rule follows the same look-up-then-pass-through
      // pattern (customMessages[ruleKey]) plus a branch in the action-layer localizer.
      // a32e894e Stage 1 (owner-approved plan): the custom message is no longer shown (its box is gone from Application Timing); the standard message, which names the rule and the limit, is. Stored text is kept, unread.
      throw new LeaveBackdatingNotAllowedError(limit!, lt?.name, undefined);
    }

    // Minimum advance-notice rule (0159 / feedback 0b0fb6c3). Non-HR users are blocked when the request's
    // start date arrives with fewer than the type's minAdvanceDays days of notice ("Annual Leave must be
    // submitted at least 7 days before the leave start date"); HR admins (isAdmin) bypass for exceptional
    // cases (the override path, stamped onto the submitted event below). Judged against the same tenant-
    // local (MYT) `today` as the backdating gate and fails fast BEFORE any write. Emergency Leave already
    // returned above — it exists precisely for short-notice absence (the reporter's custom message points
    // employees to it) and the field is hidden for EL in the admin UI.
    //
    // Advance Notice — calendar days or working days (7daac043, migration 0447). The requirement is now
    // read in a configurable UNIT. The two extra reads the working-days unit needs (the roster and the
    // holiday set) are GUARDED so the calendar path — every leave type until an administrator changes one,
    // and the only path any existing tenant takes — issues no new query at all. The third condition,
    // `p.startDate > today`, is not an optimisation for its own sake: a backdated start makes the notice
    // window EMPTY, so the count is 0 whatever the roster says, and querying for it would be asking a
    // question whose answer cannot matter.
    //
    // 559b2b0e — where a converting rule applies, it was measured above (submittedLeaveTypeTx): either the application was
    // converted and this gate has nothing more to ask, or its notice is enough, for an administrator too. What is left is a
    // leave type without that setting, where an administrator keeps the pass.
    // Measured ONCE and reused: the gate, the HR-override audit stamp and the conversion stamp must all quote the same
    // figure, in the same unit.
    const notice = submitted.notice ?? await noticeForTypeTx(tx, lt, { employmentId: p.employmentId, startDate: p.startDate, today });
    const lacksNotice = notice.lacks && !submitted.conversion;
    const advanceOverride = isAdmin(ctx) && lacksNotice;
    if (lacksNotice && !isAdmin(ctx)) {
      // a32e894e Stage 1 (owner-approved plan): the custom message is no longer shown (its box is gone from Application
      // Timing); the standard message, which names the rule and the limit, is. Stored text is kept, unread.
      // 7daac043: which reading refused them, so the message says "working day(s)" when that is what was counted.
      throw new LeaveAdvanceNoticeRequiredError(notice.minAdvance!, lt.name, undefined, notice.dayType);
    }
    const consent = parseLeaveOverrideConsent(p.overrideConsent);

    // Future leave-year application gate (9aa894a4, re-based by 4b0e76ae). "Employees can only apply leave for
    // a FUTURE leave year after HR has opened it." Derive the target year from the request's START date. Only a
    // FUTURE year (strictly after today's tenant-local calendar year) is gated — a current/past year keeps
    // today's EXACT behaviour. HR admins (isAdmin) bypass for exceptional cases (the override path, stamped
    // onto the submitted event below); ordinary employees get a typed LeaveYearNotOpenError BEFORE any write.
    // Emergency Leave already returned above (it exists for urgent, current absence).
    //
    // 4b0e76ae — THE BEHAVIOUR STAYED, THE READ WENT. This used to SELECT the managed leave_year_config row for
    // the target year and ask the pure helper `leaveYearOpenForApplication` whether it was open. That module is
    // gone (its screen, its five writers and its rows), so the gate is now a FLAT standing rule with no read at
    // all. Byte-identical to the old code for any tenant with no OPEN future-year record — which, after
    // migration 0385 emptied the table, is every tenant.
    //
    // ⚠️ DO NOT "SIMPLIFY" THIS AWAY NOW THAT NOTHING IS READ. Dropping the gate would let an ordinary employee
    // book NEXT-year dates against THIS year's balance. The approval debit is stamped effectiveOn =
    // req.startDate, while openLeaveYear's `before` balance is an UNBOUNDED ledger read with no effectiveOn
    // bound, feeding BOTH resolveCarryAllowance(pol, before) and forfeit = max(0, before - carry). So that
    // booking would silently REDUCE the days an employee carries forward and INCREASE the days they forfeit at
    // the next year opening. The gate is what keeps those figures honest.
    const targetLeaveYear = Number(p.startDate.slice(0, 4));
    const currentLeaveYear = Number(today.slice(0, 4));
    const futureLeaveYear = Number.isInteger(targetLeaveYear) && targetLeaveYear > currentLeaveYear;
    const leaveYearOverride = futureLeaveYear && isAdmin(ctx);
    if (futureLeaveYear && !isAdmin(ctx)) throw new LeaveYearNotOpenError(targetLeaveYear);

    const durationType: LeaveDurationType = p.durationType ?? 'full_day';
    // Hourly-leave time window (0129): for an hourly request prefer the From/To window — the window is
    // MANDATORY at this service boundary (mirrors LeaveDurationNotAllowedError) and `hours` is derived from
    // it. The raw `p.hours` path remains a back-compat fallback for importer/legacy callers that don't supply
    // a window. fromTime/toTime are persisted (hourly only) so the approver + history can render the window.
    let fromTime: string | null = null;
    let toTime: string | null = null;
    let hours: number | null = null;
    if (durationType === 'hourly') {
      // A window (both halves required, hours derived from the span), else the raw back-compat figure, else
      // HourlyLeaveTimeRangeError — hourlyLeaveWindow, the rule previewLeaveDeduction shares (D5(c)).
      ({ hours, fromTime, toTime } = hourlyLeaveWindow(p));
    }

    // ADR-0048: a non-full-day duration must be one the leave type allows (54667f1a: its minimum days per application
    // decides, lib/leave-durations.ts), and confined to a single day. (full_day is always allowed and keeps the original
    // range path unchanged.)
    if (durationType !== 'full_day') {
      if (!leaveTypeAllowsDuration(lt, durationType)) throw new LeaveDurationNotAllowedError();
      if (p.startDate !== p.endDate) {
        throw new Error('Half-day and hourly leave must be a single day (start and end dates must match)');
      }
    }
    // b19e17cd — a half day on the first or last date: allowed where the type allows that half, on a
    // multi-day full-day application only (the Emergency decomposition refused it before reaching here).
    const halfDayEdge: LeaveHalfDayEdge | null = p.halfDayEdge ?? null;
    assertLeaveHalfDayEdgeAllowed(lt, { startDate: p.startDate, endDate: p.endDate, halfDayEdge }, durationType);
    const edgeSpan = { startDate: p.startDate, endDate: p.endDate, halfDayEdge };

    // For working_days types the leave must land on an actual working day — for full_day ranges this is the
    // existing count; for half/hourly it is the panel-fix guard so a half-day on a weekend/holiday is
    // rejected rather than silently deducted at 0.5. Run the holiday query once and reuse it for both.
    // workingDayCount is the LIST count (Full ∪ Half, unweighted) — used only for the "any working day in
    // range?" rejection guard below. workingDayWeight (4b/4c) is the actual DEDUCTED amount, which is what
    // `days` is set from for full_day — it differs from workingDayCount only when a Half marker + the
    // leave type's halfShiftFullDeduction apply (Feedback 31474452, c3d7050f, 54667f1a).
    let workingDayCount: number | null = null;
    let workingDayWeight: number | null = null;
    let workingDayFacts: { schedule: LeaveResolvedSchedule; holidays: Set<string> } | undefined;
    let creditDateWeights: {date: string; days: number}[] | undefined;
    if (lt?.counting === 'working_days') {
      // 2C (ADR-0038) + holiday grouping: holidays apply per the employee's effective set of states —
      // national (state null) ∪ those states, resolved holiday_group → work_state →
      // company.default_work_state → national-only (see resolveHolidaySet).
      const hols = await resolveHolidaySet(tx, p.employmentId, p.startDate, p.endDate);
      // c3d7050f — this type's own choice decides what a half-day shift costs.
      const sched = scheduleForLeaveType(notice.schedule ?? await resolveSchedule(tx, p.employmentId), lt);
      workingDayFacts = { schedule: sched, holidays: hols };
      // Day Type Inclusion (feedback ef6d7146): the type's re-inclusion vector (undefined ⇒ inert legacy
      // path). Both the deducted WEIGHT and the "any deductible day in range?" guard honour it so a type
      // configured to count e.g. public holidays deducts them and a half/hourly guard sees them as valid.
      const incl = normalizeDayTypeInclusion(lt?.dayTypeInclusion);
      // workingDayCount is the LIST count of deductible days — byte-identical to workingDays() when incl is
      // undefined (a Full/Half day weighs > 0, a holiday/rest day 0), and additionally counts re-included
      // day types when a vector is set.
      if (durationType === 'full_day') {
        // b19e17cd D2 — the edge date must be a day this type counts, refused with the date before counting.
        assertLeaveHalfDayEdgeCounted(edgeSpan, lt?.counting, sched, hols, incl);
        workingDayWeight = halfDayEdge
          ? edgeAwareSpanDays(edgeSpan, lt?.counting, sched, hols, incl)
          : workingDaysWeighted(p.startDate, p.endDate, hols, sched, incl);
      } else {
        workingDayCount = eachDate(p.startDate, p.endDate).filter((d) => isDeductibleDay(d, sched, hols, incl)).length;
      }
      if (leaveTypeIs(lt, 'replacement') && durationType === 'full_day' && dayCount(p.startDate, p.endDate) <= 400)
        creditDateWeights = eachDate(p.startDate, p.endDate).map(date => ({date, days: edgeAwareDayWeight(date, edgeSpan, lt?.counting, sched, hols, incl)})).filter(row => row.days > 0);
    }

    let days: number;
    if (durationType === 'full_day') {
      days = lt?.counting === 'working_days'
        ? workingDayWeight!
        : halfDayEdge ? edgeAwareSpanDays(edgeSpan, 'calendar_days', null, null) : dayCount(p.startDate, p.endDate);
      // b19e17cd — each edge half holds its slot on its edge date, so a single-date half day there clashes unless
      // the halves are complementary (and a new edge clashes with a single-date request there the same way).
      for (const half of leaveHalfDayEdgeDays(edgeSpan)) {
        await assertNoLeaveSlotConflictTx(tx,{employmentId:p.employmentId,date:half.date,slot:half.slot});
      }
      if (leaveTypeIs(lt, 'replacement') && lt?.counting !== 'working_days' && dayCount(p.startDate, p.endDate) <= 400)
        creditDateWeights = eachDate(p.startDate, p.endDate).map(date => ({date, days: edgeAwareDayWeight(date, edgeSpan, 'calendar_days', null, null)}));
    } else {
      // Single day already enforced. Working-day guard: reject a half/hourly request that falls on a
      // weekend/holiday for working_days types (workingDayCount === 0) — same error as an empty range.
      if (lt?.counting === 'working_days' && workingDayCount === 0) {
        throw new LeaveNoDaysInRangeError();
      }
      if (durationType === 'hourly') {
        // Semantic shift (0129): a From/To window is ELAPSED wall time, so the old cap at DEFAULT_STANDARD_HOURS
        // (8) is gone; the bounds (> 0, at most 24 on the single day) and the denominator live in
        // hourlyLeaveDays, which previewLeaveDeduction calls too (D5(c)).
        days = hourlyLeaveDays(hours);
      } else {
        days = 0.5; // half_day_am / half_day_pm
      }

      // AM/PM same-date conflict (ADR-0048): a non-rejected request already covering this slot blocks a new
      // one. Complementary AM + PM on the same date is allowed; everything else (same slot, a full_day, or
      // an hourly) conflicts. This is the only overlap logic — general range overlap stays out of scope.
      await assertNoLeaveSlotConflictTx(tx,{employmentId:p.employmentId,date:p.startDate,slot:durationType});
    }

    // Duplicate Leave Application Restriction (d5e51c34): AFTER the narrow AM/PM same-slot clash above, apply
    // the leave type's same-DATE double-booking policy. Runs for ALL durations (full-day included), unlike the
    // slot clash which only lives in the non-full-day branch. Extends the comparison from same-slot to same-
    // DATE range overlap: a pending/approved application whose [startDate, endDate] intersects the requested
    // [startDate, endDate]. 'restrict_same' scopes the check to the SAME leave type; 'restrict_any' matches any
    // type. 'allow'/null ⇒ no extra check (today's behaviour). Fires for admins too — double-booking is a data
    // rule, not a permission (unlike backdating/advance-notice, which isAdmin bypasses).
    const dupPolicy = lt?.duplicateApplicationPolicy ?? 'allow';
    if (dupPolicy === 'restrict_same' || dupPolicy === 'restrict_any') {
      const overlap = await tx
        .select({ id: leaveRequest.id })
        .from(leaveRequest)
        .where(
          and(
            eq(leaveRequest.employmentId, p.employmentId),
            inArray(leaveRequest.status, ['pending', 'approved']),
            lte(leaveRequest.startDate, p.endDate),
            gte(leaveRequest.endDate, p.startDate),
            ...(dupPolicy === 'restrict_same' ? [eq(leaveRequest.leaveTypeId, p.leaveTypeId)] : []),
          ),
        )
        .limit(1);
      if (overlap.length > 0) throw new DuplicateLeaveApplicationError();
    }

    if (days <= 0) throw new LeaveNoDaysInRangeError();
    // 0a9934e0 stage 1 — Minimum days per application, on the days this application charges (Emergency exempt).
    if (lt) assertMinDaysPerApplication(lt, { days, duration: durationType });

    // Configurable Negative Leave Balance Validation (0ef0defd): submit-time balance guard. When the leave type
    // has allow_negative_balance=false (the default), reject an application whose days exceed the employee's
    // AVAILABLE balance — the approved-ledger balance MINUS days already reserved by other pending requests of
    // the same type (availableLeaveBalance). allow_negative_balance=true skips this (employees may go negative;
    // the pre-existing approval-time guard is unaffected). Fires for admins too — this is a data rule about the
    // balance, mirroring the duplicate-application gate above. round2 matches the leave math (leavePreview).
    //
    // Allow Unpaid Leave (a7fab30b) takes precedence over this gate when it is on. The point of the setting is
    // that the application PROCEEDS past the balance, so refusing it here and then converting the excess would
    // be self-contradictory; instead the uncovered part is measured and carried on the request as unpaid days.
    // The measurement is against the resolved BALANCE SOURCE (cdf9ca48) — availableLeaveBalance now resolves
    // it — so a type that both borrows and allows unpaid leave overflows the borrowed balance, not its own.
    //
    // PART-COVERED IS THE CASE THAT MATTERS: 3 days requested with 1 day of balance splits 1 paid + 2 unpaid.
    // Math.max(0, available) rather than `available` itself so an already-negative balance (permitted earlier
    // under allow_negative_balance) makes the whole request unpaid rather than manufacturing extra paid days.
    let unpaidDays = 0;
    // ea12f4c1 — NO BALANCE. The type gives no days, so there is nothing to measure the application against: no ledger, event
    // quota, balance rule or consent question is read for it. Its other rules (length, yearly limit, shared group, documents,
    // approval) all run below as for any type. d5444f97 — Allow Unpaid Leave says whether every day it charges is unpaid or
    // paid, and the application records which (lib/leave-recorded-days.ts).
    const noBalance = leaveTypeHasNoBalance(lt);
    // 2e1666ba Part 3 — EVENT / LIFETIME QUOTA. A type on the 'event' cycle has no ledger grant to measure: its
    // availability is the quota left for THIS event date (eventQuotaStatus), and that figure stands in for the
    // ledger figure in every branch below, so an Override rule or Allow Unpaid Leave splits against the quota
    // exactly as they split against a balance. With neither configured the quota refuses here, naming the rule.
    const eventConfig = noBalance ? null : eventQuotaConfig(lt);
    const eventQuota = eventConfig
      ? await readEventQuotaTx(tx, { employmentId: p.employmentId, leaveTypeId: p.leaveTypeId, eventDate: requireEventDate(lt?.name ?? 'This leave', p.eventDate) }, eventConfig)
      : null;
    // dea9ee30 — a balance that does not cover the days is judged with the Daily Accrual days earned and not added yet, which this
    // transaction then adds. Before every branch below, so covered days never become unpaid leave.
    let earned = NO_DAYS_WAITING;
    const submitAvailable = async (): Promise<number> => {
      if (eventQuota) return eventQuota.available;
      const available = await availableLeaveBalance(tx, p.employmentId, p.leaveTypeId);
      if (available < days) earned = await daysNotAddedTx(tx, ctx, { schedule: lt?.dailySchedule, employmentId: p.employmentId, today, write: true });
      return round2(available + earned.days);
    };
    // ── Override Leave Application (56910869) · TRIGGER 2: the balance does not cover the application ──
    //
    // THIS IS fef49b9a, SHIPPED AS A RULE. It sits AHEAD of the three legacy branches below rather than
    // inside them because an enabled rule is HR's explicit answer to this exact situation and must not be
    // second-guessed by a setting they did not touch. With no rule configured — every leave type until HR
    // enables one — this whole block is skipped and the chain below runs byte-identically to today.
    //
    // `split_unpaid` writes NO new arithmetic: it reuses the same `unpaid_days` measurement a7fab30b
    // already ships (available balance, resolved through the BALANCE SOURCE, subtracted from the charged
    // days), so there is exactly one splitter and the preview and the outcome cannot drift. What the rule
    // adds is (a) it works without `allow_unpaid_leave` being on, because HR configured the exception here
    // instead, and (b) it requires the employee's explicit confirmation first.
    const balanceRule = noBalance ? null : resolveLeaveOverrideRule(
      normalizeLeaveOverrideRules(lt?.overrideRules),
      'insufficient_balance',
    );
    if (noBalance) {
      unpaidDays = leaveTypeEveryDayUnpaid(lt) ? days : 0;
    } else if (balanceRule) {
      const available = await submitAvailable();
      const shortfall = round2(Math.max(0, days - Math.max(0, available)));
      if (shortfall > 0) {
        // A `block` rule refuses with the SAME error the unconfigured path would — see trigger 1's note on
        // why "HR decided to refuse" and "nobody decided" must read identically to the employee. Note this
        // is STRICTER than allow_negative_balance + a floor: an explicit block is an explicit block.
        if (balanceRule.action === 'block') throw new InsufficientLeaveBalanceOnSubmitError();
        if (!consent.has(leaveOverrideConsentToken('insufficient_balance', 'split_unpaid'))) {
          throw new LeaveOverrideConsentRequiredError('insufficient_balance', 'split_unpaid', {
            fromTypeName: lt?.name,
            paidDays: round2(days - shortfall),
            unpaidDays: shortfall,
          });
        }
        unpaidDays = shortfall;
        // TWO RULES ON ONE LEAVE TYPE BOTH APPLY. When this application was already converted by trigger 1,
        // the conversion's stamp is kept and the split is recorded ALONGSIDE it — an auditor must be able to
        // see both facts, and overwriting would erase the one that explains why the type changed.
        overrideAudit = {
          ...(overrideAudit ?? { trigger: 'insufficient_balance', action: 'split_unpaid' }),
          ...(overrideAudit ? { alsoSplitUnpaid: true } : {}),
          consentAt: new Date().toISOString(), // to the unpaid days; a conversion is asked of nobody
          paidDays: round2(days - shortfall),
          unpaidDays: shortfall,
        };
      }
    } else if (lt?.allowUnpaidLeave === true) {
      const available = await submitAvailable();
      unpaidDays = round2(Math.max(0, days - Math.max(0, available)));
    } else if (eventQuota) {
      // 2e1666ba Part 3 — the quota is a ceiling, not a balance: Allow Negative Balance never lets an event type past it.
      assertEventQuotaCovers(lt?.name ?? 'This leave', eventQuota, days);
    } else if (lt?.allowNegativeBalance === false) {
      const available = await submitAvailable();
      if (round2(available - days) < 0) throw new InsufficientLeaveBalanceOnSubmitError();
    } else if (lt?.allowNegativeBalance === true && lt.maxNegativeBalance != null) {
      // bc512dc3 — going negative is permitted, but not without end. Same balance the branch above reads,
      // resolved through the BALANCE SOURCE, so the two gates never talk about different ledgers.
      const available = await submitAvailable();
      enforceMaxNegativeBalance({ name: lt.name, maxNegativeBalance: lt.maxNegativeBalance }, { available, requestedDays: days });
    }

    // Shared Leave Group (R44 4c48fd1f, re-pointed to leave-type level by r88 1ef1cf95): reject when this
    // application would push the employee's per-cycle usage across the group's members over its shared
    // total. No-op when the type is in no group, so tenants with no groups are unaffected.
    //
    // Maximum Consecutive Leave (c6ffa725 rev 2) + the shared group's per-application cap (r82a 1ef1cf95),
    // composed: how long may ONE application be. Runs FIRST of the two because it is a property of the
    // application ALONE — an employee whose whole year is untouched is still refused a too-long
    // application, and telling them "your allowance is spent" would be a lie. Both dates AND the charged
    // days are passed: a calendar-unit cap measures the span, a working-days cap measures what it charges.
    const sharedGroup = days > 0 ? await readSharedLeaveGroupLimit(tx, p.leaveTypeId) : undefined;
    await enforceApplicationLengthLimit(tx, sharedGroup, {
      leaveTypeId: p.leaveTypeId,
      startDate: p.startDate,
      endDate: p.endDate,
      chargedDays: days,
    }, lt ?? null);
    await enforceSharedLeaveGroupLimit(tx, sharedGroup, {
      employmentId: p.employmentId,
      startDate: p.startDate,
      requestedDays: days,
    });

    // Application Limits (c6ffa725): the leave TYPE's own maximum days per leave year — the rule that works
    // for types with NO entitlement balance (Unpaid Leave, Prolonged Illness Leave). Runs AFTER the balance
    // gate and the pool gate, deliberately: those are the rules an employee is most likely to be hitting,
    // and an unconfigured limit (every existing type) makes this a no-op query-and-return.
    await enforceLeaveYearApplicationLimit(tx, {
      employmentId: p.employmentId,
      leaveTypeId: p.leaveTypeId,
      startDate: p.startDate,
      requestedDays: days,
    }, lt ?? null);

    // ADR-0069: a friendly UX pre-check — the DB trigger (guard_frozen_leave_balance) is the real
    // enforcement at approval time, but failing fast here gives the employee a readable error immediately
    // instead of only at approval. Import is deferred (function-scope) to avoid a load-time circular
    // dependency: leave-encashment.ts never imports from leave.ts.
    {
      const { frozenSnapshotFor, LeaveBalanceFrozenError } = await import('./leave-encashment');
      const frozen = await frozenSnapshotFor(tx, p.employmentId, p.leaveTypeId);
      if (frozen) throw new LeaveBalanceFrozenError();
    }

    // Doc-config: now that `days` is known, enforce the conditional document gate. `days` is fractional
    // (half-day / hourly), so use strict `>` against the integer config: mandatoryAfterDays:N means "more
    // than N days" (a 2.0-day request with N=2 needs no doc; 2.5 days does). null/0 ⇒ always require.
    if (lt?.requiresDocument && !p.hasDocument) {
      const after = lt.mandatoryAfterDays;
      if (after == null || after === 0 || days > after) {
        throw new LeaveDocumentRequiredError(lt.name, after ?? undefined);
      }
    }

    // Doc-config, df384f3d — Reason is Required. A form that has the list was asked for a reason above. The callers that do
    // not (the mobile app, the assistant, the leave tools) meet it with a typed reason or a remark, as before.
    const employeeRemark = normalizeLeaveEmployeeRemark(p.employeeRemark);
    if (lt) assertLeaveReasonOrRemark(lt, p.reason, employeeRemark);
    // The bounded action promises the exact human text shown at review. Keep the canonical
    // normalization policy; refuse instead of silently saving a different remark from that review.
    if (reviewedOwnLeave && employeeRemark !== (p.employeeRemark ?? null)) {
      throw new LeaveReviewedEffectError('unsupported');
    }

    // Phase-B #13 (ADR-0062): EA s.37 maternity paid-ALLOWANCE eligibility. The 98-day LEAVE is granted
    // regardless; the paid ALLOWANCE is a separate entitlement. When the s.37 facts (surviving-children +
    // confinement date) are supplied, compute the decision — it OVERRIDES the maternity leave-type paid
    // default: withheld ⇒ allowance_eligible=false ⇒ unpaidDaysByEmployment treats the days as unpaid. When
    // the inputs are absent (legacy/UI-not-updated), default conservatively to PAID (allowance_eligible left
    // NULL) and surface a "paid-allowance unconfirmed" warning so HR can confirm — never silently wrong.
    let maternity: {
      survivingChildren: number | null;
      confinementDate: string | null;
      allowanceEligible: boolean | null;
      event: Record<string, unknown>;
    } | null = null;
    let maternityAllowanceWarning = false;
    if (lt?.code === MATERNITY_LEAVE_CODE) {
      const hasInputs = p.confinementDate != null && p.survivingChildren != null;
      if (hasInputs) {
        const [emp] = await tx
          .select({ hiredOn: employment.hiredOn })
          .from(employment)
          .where(eq(employment.id, p.employmentId))
          .limit(1);
        const decision = maternityAllowanceEligibility(emp!.hiredOn, p.confinementDate!, p.survivingChildren!);
        maternity = {
          survivingChildren: p.survivingChildren!,
          confinementDate: p.confinementDate!,
          allowanceEligible: decision.eligible,
          event: {
            allowanceEligible: decision.eligible,
            reason: decision.reason ?? null,
            qualifyingService: decision.qualifyingService,
            survivingChildren: p.survivingChildren!,
            confinementDate: p.confinementDate!,
            unconfirmed: false,
          },
        };
      } else {
        // Belt-and-braces: inputs unconfirmed → keep the leave paid (allowance_eligible NULL) + warn.
        maternityAllowanceWarning = true;
        maternity = {
          survivingChildren: p.survivingChildren ?? null,
          confinementDate: p.confinementDate ?? null,
          allowanceEligible: null,
          event: {
            allowanceEligible: null,
            reason: null,
            qualifyingService: null,
            survivingChildren: p.survivingChildren ?? null,
            confinementDate: p.confinementDate ?? null,
            unconfirmed: true,
          },
        };
      }
    }

    // Partial Leave Approval — single-request model (ADR-0068, supersedes 0131's child-row split). When the
    // type opts into per-date approval AND the request is single-approver, a multi-day FULL-DAY WORKING-DAYS
    // request stays ONE leave_request row and gets one leave_request_date sub-row per working date (below,
    // after the single insert). The approver then decides each date via decideLeaveDate in the request detail
    // view — one inbox row, not one-per-day. The gate (§4C) excludes: calendar-counted types (kept as a whole
    // span), half/hourly (single-day, forced start===end above), REPLACEMENT (TOIL consume-on-approve
    // interaction), and — critically — MULTI-STEP requests (per-date × the manager→HR chain is deferred;
    // such a request falls through to today's whole-request decideLeave chain with NO per-date rows, so
    // deployed multi-step data is never stranded). "route by whether leave_request_date rows exist" is safe
    // precisely because rows are only ever created for single-approver requests. EL was already routed above.
    //
    // r79 0322 — "single-step" is no longer a COMPANY flag, it is this request's RESOLVED CHAIN having at
    // most one level: the same LENGTH prepareApprovalSteps branches on (isMultiStepChain), resolved from the same
    // helper with the same day count, so the per-date rows and the step rows can never disagree about the
    // request's shape. An unresolvable employment stays ineligible, exactly as `multi === false` did.
    const canUsePerDateApproval =
      durationType === 'full_day' &&
      lt?.counting === 'working_days' &&
      !!lt?.perDateApproval &&
      !leaveTypeIs(lt, 'replacement') &&
      p.startDate !== p.endDate &&
      // Allow Unpaid Leave (a7fab30b): a part-unpaid request is excluded, for the same reason REPLACEMENT is —
      // the two features have no agreed answer between them. The paid/unpaid boundary is a QUANTITY of days,
      // not an attribution to particular dates, so "approve Tuesday, reject Wednesday" cannot say which of the
      // two was the unpaid one, and any rule we invented would silently change what the employee is paid.
      // The request still goes through normally, just as one whole-span decision.
      unpaidDays === 0;
    const resolvedChain = canUsePerDateApproval
      ? await resolveRequestApprovalChain(tx, p.employmentId, p.leaveTypeId, days)
      : undefined;
    // d2736b4c: still the configured LENGTH. A one-level chain keeps per-date approval; when that level is not
    // a plain Direct Superior it also gets its one step row, and the per-date decide paths check it
    // (assertCanDecidePerDateTx), so per-date approval and the configured approver now agree.
    const perDateEligible = resolvedChain != null && !isMultiStepChain(resolvedChain.chain);

    if (reviewedOwnLeave) {
      // Reuse THIS execution's calculations, not a second preview. This adds no lock or retry:
      // the future action command must also protect against concurrent dependency/source changes.
      if (today !== todayInKualaLumpur() || p.startDate < today || backdatedOverride || advanceOverride
        || leaveYearOverride || overrideAudit !== null || unpaidDays !== 0 || maternity !== null
        || maternityAllowanceWarning) throw new LeaveReviewedEffectError('unsupported');
      const available = await availableLeaveBalance(tx, p.employmentId, p.leaveTypeId);
      if (days !== reviewedOwnLeave.days || available !== reviewedOwnLeave.availableBalance)
        throw new LeaveReviewedEffectError('changed');
    }

    // Resolve the holiday sources before the submitted event takes the audit-chain lock.
    const holidayWarningWindows = lt?.counting === 'working_days'
      ? await readLeaveHolidayWarningWindows(tx, p.employmentId, p.startDate, p.endDate)
      : [];
    const holidayWarnings = holidayWarningWindows.flatMap(window => window.warnings);

    if (reviewedOwnLeave) {
      const reviewedWarnings = reviewedOwnLeave.holidayWarnings;
      if (holidayWarnings.length !== reviewedWarnings.length
        || holidayWarnings.some((warning, index) => {
          const reviewed = reviewedWarnings[index];
          return warning.country !== reviewed.country || warning.state !== reviewed.state
            || warning.year !== reviewed.year || warning.loaded !== reviewed.loaded
            || warning.required !== reviewed.required;
        })) throw new LeaveReviewedEffectError('changed');
    }

    const { id, submittedEventId } = await insertLeaveRequest(tx, ctx, {
      employmentId: p.employmentId,
      leaveTypeId: p.leaveTypeId,
      startDate: p.startDate,
      endDate: p.endDate,
      days,
      durationType,
      halfDayEdge,
      halfShiftFullDeduction: workingDayFacts?.schedule.halfCountsFull ?? null,
      hours,
      fromTime,
      toTime,
      reason: p.reason ?? null,
      leaveReasonId: p.leaveReasonId ?? null,
      employeeRemark,
      parentGroupId: null,
      mandatoryAfterDays: lt?.mandatoryAfterDays ?? null,
      // Allow Unpaid Leave (a7fab30b): the uncovered portion measured at the balance guard above. 0 ⇒ stored
      // as NULL (fully paid), so a type with the setting off writes exactly what it writes today.
      unpaidDays,
      paidWithoutBalance: noBalance && unpaidDays === 0,
      survivingChildren: maternity?.survivingChildren ?? null,
      confinementDate: maternity?.confinementDate ?? null,
      allowanceEligible: maternity?.allowanceEligible ?? null,
      maternityAllowanceEvent: maternity?.event ?? null,
      // 2e1666ba Part 3 — the event the quota was measured for; NULL for every type not on the event cycle.
      eventDate: eventQuota ? eventQuota.eventDate : null,
      resubmittedFromId: resubmission?.resubmittedFromId ?? null,
      // Configurable backdated-leave restriction (0133): stamp the override onto the submitted event only when
      // an HR admin actually bypassed the type's limit (computed at the guard above).
      backdatingAudit: backdatedOverride
        ? { daysBackdated: daysBetween(p.startDate, today), backdatingLimitDays: limit }
        : null,
      // Minimum advance-notice rule (0159): stamp the override onto the submitted event only when an HR admin
      // actually bypassed the type's required notice (computed at the guard above).
      minAdvanceAudit: advanceOverride
        ? // 7daac043 — the notice given in the unit the rule was JUDGED in (measured once at the
          // gate), not a fresh calendar count. An override record that says "5 days of notice against a
          // requirement of 7" while the rule counted 3 working days describes an override that never happened.
          { daysInAdvance: notice.given, minAdvanceDays: notice.minAdvance, dayType: notice.dayType }
        : null,
      // Leave Year Configuration (9aa894a4): stamp the override onto the submitted event only when an HR admin
      // actually applied for a not-yet-open future leave year (computed at the gate above).
      leaveYearAudit: leaveYearOverride ? { targetYear: targetLeaveYear } : null,
      // Override Leave Application (56910869): null on every application no rule changed, which is every
      // application until HR enables a rule — so the ordinary payload is byte-identical to before.
      overrideAudit,
      resolvedApprovalChain: resolvedChain,
    }, reviewedOwnLeave !== undefined);
    await earned.record();

    // Replacement Leave deliberately has no per-date approval rows. Retain the canonical weights
    // computed by THIS submission so the earned-credit reader never guesses from a later calendar.
    // This provenance does not allocate or consume credits; the approval command remains their owner.
    if (creditDateWeights) await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'leave-request', aggregateId: id,
      eventType: 'leave-request.credit-dates.frozen', actor: actorOf(ctx), subjectEmploymentId: p.employmentId,
      payload: {creditDates: {version: 1, totalDays: days, dates: creditDateWeights}},
    });

    // Partial Leave Approval — single-request model (ADR-0068 §4B). When the type is opted-in (§4C gate above)
    // and the span has >1 working date, insert one leave_request_date sub-row per working date (status
    // 'pending') IN THE SAME TRANSACTION as the single request. These are the per-date decision handles the
    // approver flips in the detail view via decideLeaveDate; the span consumers (§4A) read them so only the
    // approved dates count as leave. The submitted event's payload carries perDate so the whole submission is
    // captured on ONE aggregate event. Substrate: the per-date INSERTs are sub-rows of a single aggregate whose
    // lifecycle is captured by the aggregate's submitted (with perDate) + per-date-decided events — no separate
    // event per sub-row insert.
    let perDate: { date: string; days: number }[] = [];
    if (perDateEligible && workingDayFacts) {
      const { schedule: sched, holidays: hols } = workingDayFacts;
      // Day Type Inclusion (feedback ef6d7146): the per-date sub-rows must span exactly the DEDUCTIBLE dates
      // (re-included day types included) and carry each date's inclusion-aware weight, so sum(perDate.days)
      // still equals the request's weighted `days` and no re-included day is stranded outside per-date approval.
      const incl = normalizeDayTypeInclusion(lt?.dayTypeInclusion);
      const dates = eachDate(p.startDate, p.endDate).filter((d) => isDeductibleDay(d, sched, hols, incl));
      if (dates.length > 1) {
        // Feedback 31474452: each date carries ITS OWN weight (1 for Full, 0.5/1.0 for Half per the company
        // toggle) rather than always-1 "one whole working day by construction" — so sum(perDate.days) equals
        // the request's WEIGHTED total (days, set above from workingDayWeight), not merely its date count.
        // b19e17cd — each edge date's row carries 0.5 (edgeAwareDayWeight), so the rows still sum to `days`.
        perDate = dates.map((d) => ({ date: d, days: edgeAwareDayWeight(d, edgeSpan, lt?.counting, sched, hols, incl) }));
        await tx.insert(leaveRequestDate).values(
          perDate.map((pd) => ({
            tenantId: ctx.tenantId,
            leaveRequestId: id,
            subjectEmploymentId: p.employmentId,
            leaveDate: pd.date,
            days: pd.days.toFixed(2),
            status: 'pending' as const,
          })),
        );
        // Extend the already-appended submitted event with the per-date breakdown (append a companion command
        // event on the same aggregate so the submitted fact + its date breakdown are both queryable).
        await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'leave-request',
          aggregateId: id,
          eventType: 'leave-request.per-date.initialized',
          actor: actorOf(ctx),
          subjectEmploymentId: p.employmentId,
          payload: { perDate },
        });
      }
    }

    if (p.document) await addLeaveAttachmentTx(tx, ctx, { leaveRequestId: id, ...p.document });
    else if (resubmission?.keptAttachment) {
      await copyLeaveAttachmentTx(tx, ctx, { leaveRequestId: id, fromLeaveRequestId: resubmission.resubmittedFromId, attachmentId: resubmission.keptAttachment.id });
    }

    // Phase-B #15 — holiday-completeness guard. A working_days request's day count depends on the gazetted
    // holidays loaded for the employee's (state, year). If fewer than the s.60D minimum of 11 are loaded,
    // warn LOUDLY (domain event + returned warning) but do NOT block — the count may be wrong until HR loads
    // the rest of the state gazette. Only meaningful for working_days types (calendar types ignore holidays).
    for (const window of holidayWarningWindows) {
      await appendHolidayCompletenessWarnings(tx, ctx, {
        module: 'leave', aggregateType: 'leave-request', aggregateId: id, subjectEmploymentId: p.employmentId,
        context: { leaveRequestId: id, startDate: window.from, endDate: window.to },
      }, window.warnings);
    }

    return {
      leaveRequestId: id,
      ...(submittedEventId ? { submittedEventId } : {}),
      days,
      parentGroupId: null,
      children: [{ id, code: lt?.code ?? '', days }],
      ...(maternityAllowanceWarning ? { maternityAllowanceWarning: true } : {}),
      ...(holidayWarnings.length ? { holidayWarnings } : {}),
    };
  };
  // A refusal after the conversion is about the leave type the application was converted into (leaveTypeOfRefusal).
  const perform = async (tx: Tx, sharedAccess = false) => {
    try {
      return await submit(tx, sharedAccess);
    } catch (error) {
      if (convertedInto && error instanceof Error && !isDatabaseError(error)) refusedAsType.set(error, { id: convertedInto.id, name: convertedInto.name, i18n: convertedInto.i18n });
      throw error;
    }
  };
  if (existingTx) return perform(existingTx);
  if (ctx.userId && ctx.personId && !ctx.agent && !isAdmin(ctx)
    && (p.durationType ?? 'full_day') === 'full_day' && !p.document && !p.hasDocument
    && !p.overrideConsent?.length && p.reasonCategory === undefined && !p.unpaidConsent
    && p.survivingChildren === undefined && p.confinementDate === undefined && p.eventDate === undefined) {
    try {
      return await withTenant(ctx, tx => perform(tx, true));
    } catch (error) {
      if (error !== retryWithExclusiveAccess) throw error;
    }
  }
  return withTenant(ctx, perform);
}

/** Feedback 31474452 (Step 5): pre-submission preview — "this will deduct X day(s), balance before/after" —
 *  for the day-based durations only (full_day, half_day_am, half_day_pm; hourly keeps its existing
 *  client-side display, see components/leave-duration-fields.tsx hourlyTotal). Read-only: no domain event, no
 *  write. Mirrors (but does not duplicate) requestLeave's day-counting math so the preview and the actual
 *  submission can never drift on the FULL-DAY figure — both read the same resolveSchedule/dayWeight/
 *  workingDaysWeighted helpers. Runs under the caller's own session (RLS on leave_ledger/leave_type already
 *  scopes what is readable) and validates employmentId is real/visible exactly like requestLeave does (a
 *  bogus or out-of-scope id simply yields no leave-type match / RLS-empty balance, never a throw here — the
 *  UI's own employment <select> is the real gate, same trust boundary as requestLeave itself).
 *  Emergency Leave: returns the weighted span total as `days` with `isEmergencySplit: true` — the actual
 *  sick/annual/unpaid split (and the unpaid-consent gate) is only resolved authoritatively at submission. c3d7050f: a
 *  half-day shift in it weighs what Annual Leave deducts; Sick Leave's share is known only at submission. */
export async function previewLeaveDeduction(
  ctx: SessionContext,
  p: {
    employmentId: string;
    leaveTypeId: string;
    startDate: string;
    endDate: string;
    durationType?: LeaveDurationType;
    /** b19e17cd — the half days on the first and last dates. Counted only on a multi-day full-day span that is not
     *  the Emergency decomposition (the cases submission accepts); ignored otherwise, as submission refuses them. */
    halfDayEdge?: LeaveHalfDayEdge | null;
    /** Employee apply-popup day-by-day panel: when set (and only for a full_day span) the SAME computation
     *  that produced `days` also returns its per-date detail as `dayRows`. Absent ⇒ byte-identical work, so
     *  every existing caller (notably app/me/actions.ts myPreviewLeaveDeduction) is untouched. */
    includeDayRows?: boolean;
    /** Opt-in available estimate after pending reservations, from availableLeaveBalance. The legacy
     * balanceAvailable/balanceAfter fields remain the raw-ledger preview for existing consumers. */
    includeAvailableBalance?: boolean;
    /** Opt-in read-only warning projection through the same dated-calendar owner as submission. */
    includeHolidayWarnings?: boolean;
    /** Override Leave Application (56910869): the tenant-local "today" the advance-notice trigger is judged
     *  against — the same value the action layer passes to requestLeave, so the pop-out the employee is
     *  shown and the rule the submission applies can never describe different days. Defaults as requestLeave
     *  does, so every existing caller is untouched. */
    today?: string;
    /** D5(c), 2026-10-28 — an hourly request's From/To window (or the raw legacy hours). When present on an
     *  hourly duration, `days` is the figure requestLeave deducts (hourlyLeaveWindow + hourlyLeaveDays, the
     *  shared rule, which also throws HourlyLeaveTimeRangeError for a malformed window). Absent ⇒ the 0.5
     *  placeholder this preview always returned for a non-full day, so every existing caller is untouched. */
    fromTime?: string;
    toTime?: string;
    hours?: number;
    /** 2e1666ba Part 3 — the event date of an Event / Lifetime Quota application. For such a type the preview's
     *  balance figures are the quota left for that event (a new event's when absent); ignored for any other type. */
    eventDate?: string;
  },
  /** Caller-scoped transaction for a command's live recheck. This preview remains advisory:
   * requestLeave owns eligibility, acceptance and the persisted deduction. */
  existingTx?: Tx,
): Promise<{
  days: number;
  balanceAvailable: number;
  balanceAfter: number;
  hasHalfScheduleDate: boolean;
  isEmergencySplit: boolean;
  availableBalance?: number;
  availableAfter?: number;
  holidayWarnings?: HolidayCompletenessWarning[];
  dayRows?: LeaveApplyDayRow[];
  /** Allow Unpaid Leave (a7fab30b): how many of `days` the balance will NOT cover, so the employee is told
   *  BEFORE submitting rather than discovering it on a payslip. 0 (and absent on every type that has not
   *  opted in) ⇒ the whole request is paid. Computed from the same availableLeaveBalance the submit-time
   *  guard uses, so the warning and the outcome agree. */
  unpaidDays?: number;
  /** Override Leave Application (56910869): the rule(s) that WOULD change this application if it were
   *  submitted now, so the form can tell the employee what will happen and collect the confirmation unpaid
   *  days need. After a conversion (559b2b0e) every other figure here is the final leave type's. Absent (never an empty array) when no rule fires — which is every leave type until
   *  HR enables one, so no other type gains a line.
   *
   *  ADVISORY ONLY. The service re-evaluates every trigger at submission, converts by itself and refuses the
   *  unpaid split without its token; this exists so the employee KNOWS, not so the client can decide. `block` rules
   *  are reported too — the form shows why the application will be refused rather than letting the employee
   *  fill the whole thing in first. */
  overrides?: LeaveOverridePreview[];
  /** 2e1666ba Part 3 — present only for an Event / Lifetime Quota type: where the event stands against the quota.
   *  Its `available` is also the figure every balance field above reports for such a type. */
  eventQuota?: EventQuotaStatus;
  /** b19e17cd D2 — the chosen half-day date when it is not a day this type counts (a holiday or rest day). The
   *  submission refuses it (LeaveHalfDayEdgeNotWorkingDayError); the form says so before the employee submits. */
  halfDayEdgeNotWorkingDay?: readonly LeaveHalfDayEdgeNotWorkingDay[];
}> {
  const previewDurationType: LeaveDurationType = p.durationType ?? 'full_day';
  // D5(c): resolved before the transaction, as requestLeave resolves the window before it counts a day.
  const hourlyDays =
    previewDurationType === 'hourly' && (p.fromTime || p.toTime || p.hours != null) ? hourlyLeaveDays(hourlyLeaveWindow(p).hours) : null;
  const perform = async (tx: Tx) => {
    const durationType: LeaveDurationType = previewDurationType;
    const readType = async (id: string) => (await tx
      // Day Type Inclusion (feedback ef6d7146): projected so the preview's day-count matches what submission
      // will deduct (both run through workingDaysWeighted with the same inclusion vector — no preview drift).
      .select({
        id: leaveType.id,
        code: leaveType.code,
        role: leaveType.role,
        counting: leaveType.counting,
        dayTypeInclusion: leaveType.dayTypeInclusion,
        // c3d7050f — what a half-day shift costs: this type's own choice, or for Emergency Leave the Annual Leave it is
        // taken from (owner decision D4; `code = 'ANNUAL'` is how requestEmergencyLeave finds it). No statement of its own.
        halfShiftFullDeduction: leaveType.halfShiftFullDeduction,
        annualHalfShiftFull: sql<boolean>`coalesce((select a.half_shift_full_deduction and a.counting = 'working_days'
          from leave_type a where a.tenant_id = leave_type.tenant_id and a.code = 'ANNUAL' limit 1), false)`,
        // Balance Deduction Source (cdf9ca48) / Allow Unpaid Leave (a7fab30b): the preview must read the same
        // two settings requestLeave does, or the "balance before/after" line describes a ledger the
        // application will not touch.
        balanceSourceTypeId: leaveType.balanceSourceTypeId,
        allowUnpaidLeave: leaveType.allowUnpaidLeave,
        paid: leaveType.paid, // d5444f97 — whether a No Balance day is paid
        // dea9ee30 — days earned and not added yet count here too, as the submission counts them.
        dailySchedule: dailyLeaveScheduleSql,
        // ea12f4c1 — No Balance, exactly as the submission reads it.
        entitlementType: leaveType.entitlementType,
        // Override Leave Application (56910869): the configured exceptions + the notice rule trigger 1 fires
        // on + the name the pop-out says. Read here so the preview evaluates the SAME rules the submission
        // will, rather than the form guessing from what it happens to know.
        name: leaveType.name,
        minAdvanceDays: leaveType.minAdvanceDays,
        // 7daac043: the unit that requirement is read in — projected so the preview evaluates the notice rule
        // exactly as the submission will. Unprojected, the preview would judge a working-days type on the
        // wall calendar and stay silent about a conversion the submission is about to make.
        minAdvanceDayType: leaveType.minAdvanceDayType,
        overrideRules: leaveType.overrideRules,
        // 2e1666ba Part 3 — the Event / Lifetime Quota, so the preview measures what the submission will.
        yearCycleOverride: leaveType.yearCycleOverride,
        eventDaysPerEvent: leaveType.eventDaysPerEvent,
        eventMaxEvents: leaveType.eventMaxEvents,
        eventMaxTotalDays: leaveType.eventMaxTotalDays,
      })
      .from(leaveType)
      .where(eq(leaveType.id, id))
      .limit(1))[0];
    const today = p.today ?? todayInKualaLumpur();
    const chosen = await readType(p.leaveTypeId);
    // 559b2b0e — the leave type this application would be submitted as, asked where the submission asks it: before any figure
    // is read. Every figure below is then that type's: its days, its balance, its quota and what it does with a shortfall.
    // While there is no active type to submit it as, the form says that it cannot be sent and the figures stay the chosen
    // type's.
    const conversion = chosen ? (await submittedLeaveTypeTx(tx, chosen, { employmentId: p.employmentId, startDate: p.startDate, today })).conversion : null;
    const lt = conversion?.target ? await readType(conversion.target.id) : chosen;
    const leaveTypeId = lt?.id ?? p.leaveTypeId;
    // Balance Deduction Source (cdf9ca48): EL only decomposes while it has NO configured source — the same
    // condition requestLeave branches on, so the preview never promises a split the submission will not make.
    const isEmergencySplit = leaveTypeIs(lt, 'emergency') && lt.balanceSourceTypeId == null;
    // 2e1666ba Part 3 — an event-cycle type has no ledger grant; the quota left for the event is its balance.
    // ea12f4c1 — a No Balance type is measured against nothing: its figures are 0. d5444f97 — every day below is unpaid or paid,
    // as its Allow Unpaid Leave says.
    const noBalance = leaveTypeHasNoBalance(lt);
    const previewEventConfig = noBalance ? null : eventQuotaConfig(lt);
    const previewEventDate = p.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(p.eventDate) ? p.eventDate : null;
    const eventQuota = previewEventConfig
      ? await readEventQuotaTx(tx, { employmentId: p.employmentId, leaveTypeId, eventDate: previewEventDate }, previewEventConfig)
      : undefined;
    let days = 0;
    // dea9ee30 — what the submission would add first, worked out and not written: once, and only when a figure below does not cover
    // the days. Every figure then has it, so what the form shows and what the submission is judged on are the same. 559b2b0e: asked
    // for `lt`, the leave type the application is submitted as, never for the one it was converted from.
    let waiting: Promise<DaysNotAdded> | undefined;
    const withEarned = async (balance: number): Promise<number> => {
      if (balance < days) waiting ??= daysNotAddedTx(tx, ctx, { schedule: lt?.dailySchedule, employmentId: p.employmentId, today, write: false });
      return waiting ? round2(balance + (await waiting).days) : balance;
    };
    const previewAvailable = async (): Promise<number> => noBalance ? 0
      : eventQuota ? eventQuota.available : withEarned(await availableLeaveBalance(tx, p.employmentId, leaveTypeId));
    const ledgerBalance = noBalance ? 0 : eventQuota ? eventQuota.available : await leaveBalance(tx, p.employmentId, lt?.balanceSourceTypeId ?? leaveTypeId);

    let hasHalfScheduleDate = false;
    // b19e17cd — the edge only applies where submission would accept it (it refuses the rest).
    const previewEdge: LeaveHalfDayEdge | null =
      isLeaveHalfDayEdge(p.halfDayEdge) && durationType === 'full_day' && !isEmergencySplit && p.startDate < p.endDate
        ? p.halfDayEdge : null;
    const edgeSpan = { startDate: p.startDate, endDate: p.endDate, halfDayEdge: previewEdge };
    let halfDayEdgeNotWorkingDay: readonly LeaveHalfDayEdgeNotWorkingDay[] | undefined;
    // Resolved lazily on the working_days branch below; the day-rows path re-uses them when present and
    // resolves them itself on the calendar_days branch (rows still need a SCHEDULE LABEL there).
    let hols: Set<string> | null = null;
    let sched: Awaited<ReturnType<typeof resolveSchedule>> | null = null;
    if (lt?.counting === 'working_days') {
      hols = await resolveHolidaySet(tx, p.employmentId, p.startDate, p.endDate);
      sched = await resolveSchedule(tx, p.employmentId);
      sched = isEmergencySplit
        ? scheduleForLeave(sched, lt.annualHalfShiftFull)
        : scheduleForLeaveType(sched, lt);
      hasHalfScheduleDate = eachDate(p.startDate, p.endDate).some((d) => {const rotated=sched!.rotationKindOn?.(d);return rotated ? rotated==='half' : sched!.halfDaysIso.includes(isoWeekday(d));});
      if (durationType === 'full_day' || isEmergencySplit) {
        const incl = normalizeDayTypeInclusion(lt?.dayTypeInclusion);
        if (previewEdge) {
          try {
            assertLeaveHalfDayEdgeCounted(edgeSpan, lt?.counting, sched, hols, incl);
          } catch (e) {
            if (!(e instanceof LeaveHalfDayEdgeNotWorkingDayError)) throw e;
            halfDayEdgeNotWorkingDay = e.days;
          }
          days = edgeAwareSpanDays(edgeSpan, lt?.counting, sched, hols, incl);
        } else {
          days = workingDaysWeighted(p.startDate, p.endDate, hols, sched, incl);
        }
      } else {
        days = hourlyDays ?? 0.5; // half_day_am / half_day_pm — D4: unaffected by the half-schedule toggle; hourly: D5(c)
      }
    } else if (durationType === 'full_day' || isEmergencySplit) {
      days = previewEdge ? edgeAwareSpanDays(edgeSpan, 'calendar_days', null, null) : dayCount(p.startDate, p.endDate);
    } else {
      days = hourlyDays ?? 0.5;
    }

    // ── Employee apply-popup day-by-day rows (opt-in) ────────────────────────────────────────────────
    // Folded into THIS call rather than a second action so the per-date "Leave applied" column can never
    // contradict `days` above: one computation, one snapshot, one transaction. Half/hourly durations are
    // always a single date and carry no real range, so rows are full_day-only.
    let dayRows: LeaveApplyDayRow[] | undefined;
    if (p.includeDayRows && durationType === 'full_day' && lt) {
      dayRows = await resolveApplyDayRows(tx, {
        employmentId: p.employmentId,
        startDate: p.startDate,
        endDate: p.endDate,
        halfDayEdge: previewEdge,
        counting: lt.counting,
        inclusion: normalizeDayTypeInclusion(lt.dayTypeInclusion),
        hols,
        sched,
      });
    }

    // Allow Unpaid Leave (a7fab30b): the same measurement requestLeave will make — availableLeaveBalance
    // (ledger minus everything already reserved), not the raw ledger balance above, because a pending
    // application the employee already filed is a day they no longer have. Only computed for an opted-in
    // type, so no extra query on any other type.
    const unpaidDays = noBalance ? (leaveTypeEveryDayUnpaid(lt) ? days : 0)
      : lt?.allowUnpaidLeave === true
        ? round2(Math.max(0, days - Math.max(0, await previewAvailable())))
        : 0;

    // ── Override Leave Application (56910869): what will happen to this application, or be asked ───────
    //
    // The rules are evaluated here rather than mirrored client-side, and by the same helpers the submission uses
    // (submittedLeaveTypeTx, availableLeaveBalance), so the form cannot promise a conversion the submission will not
    // make or stay silent about one it will. Both bind everyone who sends an application, an administrator too.
    const overrides: LeaveOverridePreview[] = [];
    if (conversion) {
      overrides.push({
        toTypeName: conversion.target?.name ?? null,
        trigger: 'advance_notice_not_met',
        action: 'convert_to_emergency',
        consentToken: leaveOverrideConsentToken('advance_notice_not_met', 'convert_to_emergency'),
        needsConsent: leaveOverrideNeedsConsent('convert_to_emergency'),
        fromTypeName: chosen?.name ?? null,
        daysInAdvance: conversion.notice.given,
        minAdvanceDays: conversion.notice.minAdvance,
        minAdvanceDayType: conversion.notice.dayType,
      });
    }
    if (lt) {
      const balanceRule = noBalance ? null : resolveLeaveOverrideRule(normalizeLeaveOverrideRules(lt.overrideRules), 'insufficient_balance');
      if (balanceRule) {
        const available = await previewAvailable();
        const shortfall = round2(Math.max(0, days - Math.max(0, available)));
        if (shortfall > 0) {
          overrides.push({
            trigger: 'insufficient_balance',
            action: balanceRule.action,
            consentToken: leaveOverrideConsentToken('insufficient_balance', balanceRule.action),
            needsConsent: leaveOverrideNeedsConsent(balanceRule.action),
            fromTypeName: lt.name ?? null,
            paidDays: round2(days - shortfall),
            unpaidDays: shortfall,
          });
        }
      }
    }

    const availableBalance = p.includeAvailableBalance
      ? await previewAvailable()
      : undefined;
    const holidayWarnings = p.includeHolidayWarnings
      ? lt?.counting === 'working_days'
        ? (await readLeaveHolidayWarningWindows(tx, p.employmentId, p.startDate, p.endDate)).flatMap(window => window.warnings)
        : []
      : undefined;
    const balanceAvailable = noBalance || eventQuota ? ledgerBalance : await withEarned(ledgerBalance);
    // Only the covered part comes off the balance (a7fab30b): subtracting the unpaid days too would show the employee a balance
    // the approval will never produce. unpaidDays is 0 for every other type. d5444f97: nothing comes off for a No Balance type,
    // whether its days are paid or unpaid.
    const fromBalance = noBalance ? 0 : days - unpaidDays;
    return {
      days,
      balanceAvailable,
      balanceAfter: round2(balanceAvailable - fromBalance),
      hasHalfScheduleDate,
      isEmergencySplit,
      ...(dayRows ? { dayRows } : {}),
      ...(unpaidDays > 0 ? { unpaidDays } : {}),
      ...(overrides.length ? { overrides } : {}),
      ...(availableBalance !== undefined
        ? { availableBalance, availableAfter: round2(availableBalance - fromBalance) }
        : {}),
      ...(holidayWarnings !== undefined ? { holidayWarnings } : {}),
      ...(eventQuota ? { eventQuota } : {}),
      ...(halfDayEdgeNotWorkingDay ? { halfDayEdgeNotWorkingDay } : {}),
    };
  };
  return existingTx ? perform(existingTx) : withTenant(ctx, perform);
}

/** One rule the apply form must tell the employee about before they submit. Flat + serialisable: it crosses
 *  the server/client boundary as a plain object on a server action's return value. */
export type LeaveOverridePreview = {
  trigger: LeaveOverrideTrigger;
  action: LeaveOverrideAction;
  /** What the form posts back as `overrideConsent` when the employee says Yes. */
  consentToken: string;
  /** true only for `split_unpaid`: the unpaid days. A refusal asks nothing, and neither does a conversion (559b2b0e). */
  needsConsent: boolean;
  fromTypeName: string | null;
  /** Of a conversion, the leave type the application is submitted as; null: there is no active one, so it cannot be sent. */
  toTypeName?: string | null;
  daysInAdvance?: number;
  minAdvanceDays?: number | null;
  /** 7daac043 — the unit BOTH figures above are measured in, carried so the form is never left describing a
   *  working-days rule with a calendar-days number. */
  minAdvanceDayType?: AdvanceNoticeDayType;
  paidDays?: number;
  unpaidDays?: number;
};

/** Employee apply-popup day-by-day panel: what ONE date is on the employee's LEAVE schedule. Rest and Off
 *  day are ONE bucket ('rest_day'), matching dayWeight's Phase-A collapse — splitting them here would let the
 *  panel disagree with the deducted-days figure right above it. */
export type LeaveApplyDayStatus = 'working_day' | 'half_working_day' | 'rest_day' | 'public_holiday';

/** One row of the apply-popup day-by-day panel. `days` is the EXACT dayWeight this date contributes, so the
 *  rows always sum to previewLeaveDeduction's reported `days`. */
export type LeaveApplyDayRow = { date: string; status: LeaveApplyDayStatus; days: number };

/** Longest span the day-by-day panel will materialise. Beyond this the panel simply does not appear (the
 *  link is hidden) rather than shipping thousands of rows into the popup. */
const APPLY_DAY_ROWS_MAX_SPAN = 400;

/** Per-date detail for the apply popup. Classification order MIRRORS dayWeight (holiday → Full → Half → rest)
 *  so the label and the weight can never describe different things. substrate: read-only, no event. */
async function resolveApplyDayRows(
  tx: Tx,
  p: {
    employmentId: string;
    startDate: string;
    endDate: string;
    /** b19e17cd — the edge date's row weighs 0.5 ("Yes (0.5)"), so the rows still sum to `days`. */
    halfDayEdge?: LeaveHalfDayEdge | null;
    counting: string | null;
    inclusion: DayTypeInclusion | undefined;
    hols: Set<string> | null;
    sched: Awaited<ReturnType<typeof resolveSchedule>> | null;
  },
): Promise<LeaveApplyDayRow[] | undefined> {
  if (p.endDate < p.startDate) return undefined;
  if (dayCount(p.startDate, p.endDate) > APPLY_DAY_ROWS_MAX_SPAN) return undefined;
  // resolveSchedule falls back to Mon-Fri when its employment join is empty (the deduction math depends on
  // that fallback and is NOT changed). For the ROWS we must not render a confident invented calendar for an
  // employment this session cannot see under RLS, so gate on the employment actually resolving.
  const [emp] = await tx
    .select({ id: employment.id })
    .from(employment)
    .where(eq(employment.id, p.employmentId))
    .limit(1);
  if (!emp) return undefined;
  const hols = p.hols ?? (await resolveHolidaySet(tx, p.employmentId, p.startDate, p.endDate));
  const sched = p.sched ?? (await resolveSchedule(tx, p.employmentId));
  return eachDate(p.startDate, p.endDate).map((date) => {
    const dow = isoWeekday(date);
    const rotated = sched.rotationKindOn?.(date);
    const status: LeaveApplyDayStatus = hols.has(date)
      ? 'public_holiday'
      : (rotated ? rotated === 'full' : sched.workingDaysIso.includes(dow))
        ? 'working_day'
        : (rotated ? rotated === 'half' : sched.halfDaysIso.includes(dow))
          ? 'half_working_day'
          : 'rest_day';
    // A calendar_days type deducts every date in the span, whatever the schedule says — the label still
    // reflects the schedule, so the rows keep summing to the reported total in both counting modes.
    const days = p.halfDayEdge
      ? edgeAwareDayWeight(date, p, p.counting === 'working_days' ? 'working_days' : 'calendar_days', sched, hols, p.inclusion)
      : p.counting === 'working_days' ? dayWeight(date, sched, hols, p.inclusion) : 1;
    return { date, status, days };
  });
}

/** Read dated holiday warnings and retain the source windows for the submission audit. */
async function readLeaveHolidayWarningWindows(
  tx: Tx,
  employmentId: string,
  startDate: string,
  endDate: string,
) {
  const periods=(await holidayCalendarPeriodsByEmploymentTx(tx,[employmentId],startDate,endDate)).get(employmentId)??[];
  const segments=await companySegmentsForPeriod(tx,employmentId,startDate,endDate);
  const windows: { from: string; to: string; warnings: HolidayCompletenessWarning[] }[] = [];
  const seen = new Set<string>();
  for(const segment of segments)for(const window of holidayCalendarWindows(segment.from,segment.to,periods)){
    const eff=await effectiveHolidayState(tx,employmentId,segment.companyId,window.from);
    if(!eff||eff.skipCompleteness)continue;
    // 66b9acc6 (stage 2) — a year the employee's Holiday Group has saved is its ticks, not the gazette: no gazette guard.
    const years=yearsSpanned(window.from,window.to).filter(year=>!eff.tickedYears?.includes(year)).filter(year=>{
      const key=JSON.stringify([eff.country,eff.state,year]);if(seen.has(key))return false;seen.add(key);return true;
    });
    const warnings = await readHolidayCompletenessWarnings(tx, eff.country, eff.state, years);
    if (warnings.length) windows.push({ from: window.from, to: window.to, warnings });
  }
  return windows;
}

/** One application an Emergency Leave submission is filed as. */
type EmergencyLeavePart = {
  typeId: string;
  code: 'SICK' | 'ANNUAL' | 'UNPAID';
  name: string;
  i18n: Record<string, { name: string }> | null;
  startDate: string;
  endDate: string;
  days: number;
  /** c3d7050f — the half-day-shift rule its dates were weighed by, stamped on the application; null: calendar days. */
  halfShiftFullDeduction: boolean | null;
};

/**
 * 4ba2e127 — THE SPLIT, WORKED OUT AND NOTHING WRITTEN: the applications an Emergency Leave submission over these dates
 * would be filed as, in the order they are written. requestEmergencyLeave writes exactly these, and the leave form asks the
 * same question to show who would approve each of them, so the two cannot disagree. This reads the leave types, balances,
 * holidays and schedule and puts dates to the parts; how the days are shared is planEmergencyPaidParts. Refuses what the
 * submission refuses (a part of a day, no days, Annual or Unpaid Leave not configured); the consent to unpaid days is the
 * submission's own.
 */
async function planEmergencyLeavePartsTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    startDate: string;
    endDate: string;
    durationType?: LeaveDurationType;
    halfDayEdge?: LeaveHalfDayEdge | null;
    reasonCategory?: EmergencyReasonCategory;
    today?: string;
  },
  /** dea9ee30 — the submission adds the Daily Accrual days it counts here; the leave form only counts them. */
  addEarned: boolean,
): Promise<{ parts: EmergencyLeavePart[]; days: number; earned: DaysNotAdded[] }> {
  // EL is full-day-range only (no durations allow-list) — reject a non-full-day request explicitly.
  // b19e17cd — and a half day on the first or last date: the decomposition carves whole days into its children.
  if ((p.durationType && p.durationType !== 'full_day') || p.halfDayEdge != null) {
    throw new LeaveDurationNotAllowedError();
  }
  const isIllness = p.reasonCategory === 'illness';
  // Resolve ANNUAL + UNPAID (+ SICK for illness) type ids for the tenant. ANNUAL + UNPAID are required for the
  // decomposition; SICK is only needed (and only used) for the illness path.
  const childTypes = await tx
    .select({
      id: leaveType.id, code: leaveType.code, name: leaveType.name, i18n: leaveType.i18n,
      counting: leaveType.counting, halfShiftFullDeduction: leaveType.halfShiftFullDeduction, dailySchedule: dailyLeaveScheduleSql,
    })
    .from(leaveType)
    .where(inArray(leaveType.code, ['ANNUAL', 'UNPAID', 'SICK']));
  const annualType = childTypes.find((t) => t.code === 'ANNUAL');
  const unpaidType = childTypes.find((t) => t.code === 'UNPAID');
  const sickType = childTypes.find((t) => t.code === 'SICK');
  if (!annualType || !unpaidType) {
    throw new Error('Emergency Leave requires Annual and Unpaid leave types to be configured');
  }

  // Count the span as the working-days (paid) children would (honouring the employee's holidays/state +
  // configured rest-day roster + Half-day markers) and as the UNPAID child would (calendar-days).
  // Day Type Inclusion (feedback ef6d7146): DELIBERATELY NOT applied here. Emergency Leave decomposes into
  // ANNUAL (+ SICK) + UNPAID children; EA-1955 s.60E forbids counting rest days / public holidays inside paid
  // ANNUAL leave, so re-including them via a day-type vector would be unlawful. EL therefore always counts its
  // paid portion in the byte-identical legacy working-days frame (no inclusion vector passed below).
  const hols = await resolveHolidaySet(tx, p.employmentId, p.startDate, p.endDate);
  const sched = await resolveSchedule(tx, p.employmentId);
  const uplSpanDays = dayCount(p.startDate, p.endDate);
  if (uplSpanDays <= 0) throw new LeaveNoDaysInRangeError();

  // The span's working-day dates in order — paid segments cut at boundary working-days off the front. Rest
  // days come from the SAME configured roster as the count above (audit H#3), not a hardcoded Sat/Sun.
  const workingDates = eachDate(p.startDate, p.endDate).filter((d) => isDeductibleDay(d, sched, hols));

  // Build the ordered list of PAID segments and the unpaid remainder. SICK is prepended only for an illness
  // emergency with a real SICK type + positive balance; ANNUAL always follows.
  let sickBalance = isIllness && sickType ? await leaveBalance(tx, p.employmentId, sickType.id) : 0;
  let alBalance = await leaveBalance(tx, p.employmentId, annualType.id);
  // Feedback 31474452 (4d): date-boundary WEIGHT WALK, not a naive floor/index whole-day carve — a Half-day date
  // weighs 1.0 or 0.5 but can only ever be consumed WHOLE (never split across two paid segments or split paid/unpaid
  // mid-date). The date count and the weight are tracked SEPARATELY: the unpaid remainder must compare a date count to
  // workingDates.length, never a weight sum — that mismatch is exactly what would spuriously manufacture an unpaid
  // child on a span with a half date and ample balance (the panel's Fri-Mon / Sat=half scenario).
  // c3d7050f D4 — each date weighs what the leave type it is taken from deducts (planEmergencyPaidParts).
  const sickSched = scheduleForLeaveType(sched, sickType);
  const annualSched = scheduleForLeaveType(sched, annualType);
  const weights = workingDates.map((date) => ({ sick: dayWeight(date, sickSched, hols), annual: dayWeight(date, annualSched, hols) }));
  let plan = planEmergencyPaidParts(weights, sickBalance, alBalance);
  // dea9ee30 — dates a balance does not cover, before they go to the next kind of leave: with the Daily Accrual days earned and not added yet.
  const earned: DaysNotAdded[] = [];
  const more = async (schedule: DailyLeaveSchedule): Promise<number> => {
    const found = await daysNotAddedTx(tx, ctx, { schedule, employmentId: p.employmentId, today: p.today ?? todayInKualaLumpur(), write: addEarned });
    earned.push(found);
    return found.days;
  };
  if (isIllness && sickType?.dailySchedule && plan.sick.dates < workingDates.length) {
    sickBalance = round2(sickBalance + await more(sickType.dailySchedule));
    plan = planEmergencyPaidParts(weights, sickBalance, alBalance);
  }
  if (annualType.dailySchedule && plan.sick.dates + plan.annual.dates < workingDates.length) {
    alBalance = round2(alBalance + await more(annualType.dailySchedule));
    plan = planEmergencyPaidParts(weights, sickBalance, alBalance);
  }

  const parts: EmergencyLeavePart[] = [];
  let cursor = 0; // index into workingDates of the next un-assigned working-date
  const nextStart = () => cursor === 0 ? p.startDate : eachDate(workingDates[cursor - 1], p.endDate)[1];
  // Each paid segment is a contiguous full-day application [nextStart, its last working day], at its WEIGHTED total.
  for (const seg of [
    { type: sickType, code: 'SICK' as const, sched: sickSched, ...plan.sick },
    { type: annualType, code: 'ANNUAL' as const, sched: annualSched, ...plan.annual },
  ]) {
    if (!seg.type || seg.dates === 0) continue;
    parts.push({
      typeId: seg.type.id, code: seg.code, name: seg.type.name, i18n: seg.type.i18n,
      startDate: nextStart(), endDate: workingDates[cursor + seg.dates - 1], days: seg.days,
      halfShiftFullDeduction: seg.type.counting === 'working_days' ? seg.sched.halfCountsFull : null,
    });
    cursor += seg.dates;
  }
  // The unpaid remainder is every calendar day after the last paid working-DATE (or the whole span if no
  // paid dates were carved) — a DATE-COUNT compare (cursor < workingDates.length), never a weight
  // compare, so a half-weighted-but-fully-consumed span never manufactures a spurious unpaid child.
  if (cursor < workingDates.length) {
    const startDate = nextStart();
    parts.push({
      typeId: unpaidType.id, code: 'UNPAID', name: unpaidType.name, i18n: unpaidType.i18n,
      startDate, endDate: p.endDate, days: dayCount(startDate, p.endDate),
      halfShiftFullDeduction: null, // calendar days: no date of this part is weighed by the shift
    });
  }
  return { parts, days: plan.days, earned };
}

/**
 * Emergency-Leave decomposition (0106 + Phase-B #12 / ADR-0061). EL is an application type only: this resolves
 * the paid→UPL split at submission against the employee's balances and creates up to three ordinary child
 * requests over the same dates, linked by one parent_group_id. Each child is a full-day request of its own
 * type, so it counts in its own mode natively (ANNUAL/SICK = their own counting, UNPAID = calendar-days).
 *
 * Cascade (frozen at submit):
 *   - reasonCategory 'illness' → paid SICK FIRST (EA s.60F), then ANNUAL, then UNPAID(consent). (Phase-B #12B)
 *   - otherwise               → ANNUAL, then UNPAID(consent). (the original 0106 behaviour, unchanged)
 *
 * Boundary policy (earliest-working-days-to-paid): each paid segment carves the earliest WHOLE working-days
 * (its day count floored to ≤ its real balance, H4) off the front of the span; the UNPAID child takes the
 * remaining calendar-day suffix. The split is frozen at submission; each child still gates its own balance at
 * its own approval (InsufficientLeaveBalanceError if drained meanwhile — predictable, already-tested).
 *
 * Consent gate (Phase-B #12A): when the cascade would create an UNPAID child, `unpaidConsent` MUST be true —
 * else UnpaidConsentRequiredError is thrown BEFORE any insert (nothing persisted). With consent the UNPAID
 * child is stamped with unpaid_consent_at/by and the EL event records the consent.
 */
async function requestEmergencyLeave(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    leaveTypeId: string;
    startDate: string;
    endDate: string;
    reason?: string;
    /** f03e1456 — already resolved by requestLeave; stamped on every child. */
    leaveReasonId?: string;
    durationType?: LeaveDurationType;
    /** b19e17cd — never accepted here: the decomposition splits whole days across types. */
    halfDayEdge?: LeaveHalfDayEdge | null;
    reasonCategory?: EmergencyReasonCategory;
    unpaidConsent?: boolean;
    /** 559b2b0e — what the employee wrote for the leave type they chose is kept when it is submitted as Emergency Leave. */
    employeeRemark?: string;
    today?: string;
  },
  /** Override Leave Application (56910869): present when this EL submission is the result of an
   *  advance-notice conversion rather than the employee choosing Emergency Leave. Stamped on EVERY child's
   *  submitted event AND on the EL command event, because the decomposition means there is no single row an
   *  auditor can look at — the conversion has to be findable from any of them. */
  overrideAudit?: LeaveOverrideAudit | null,
): Promise<RequestLeaveResult> {
  const plan = await planEmergencyLeavePartsTx(tx, ctx, p, true);
  const unpaidPart = plan.parts.find((part) => part.code === 'UNPAID');

  // Consent gate (Phase-B #12A): an UNPAID child requires explicit consent — throw BEFORE any insert so a
  // missing acknowledgement leaves nothing persisted. The unpaid remainder is in calendar-days, for the error
  // message (the form shows the full split itself).
  if (unpaidPart && !p.unpaidConsent) throw new UnpaidConsentRequiredError(unpaidPart.days);

  const parentGroupId = randomUUID();
  const consentAt = unpaidPart ? new Date() : null;
  const children: { id: string; code: string; days: number }[] = [];

  // Insert each part as a full-day child, in order; the UNPAID remainder, if any, is the last and consent-stamped.
  for (const part of plan.parts) {
    const { id } = await insertLeaveRequest(tx, ctx, {
      employmentId: p.employmentId, leaveTypeId: part.typeId, startDate: part.startDate, endDate: part.endDate,
      days: part.days, durationType: 'full_day', hours: null, reason: p.reason ?? null,
      halfShiftFullDeduction: part.halfShiftFullDeduction,
      leaveReasonId: p.leaveReasonId ?? null,
      employeeRemark: overrideAudit ? normalizeLeaveEmployeeRemark(p.employeeRemark) : null, parentGroupId, mandatoryAfterDays: null,
      ...(part === unpaidPart ? { unpaidConsentAt: consentAt, unpaidConsentBy: ctx.userId ?? null } : {}),
      overrideAudit: overrideAudit ?? null,
    });
    children.push({ id, code: part.code, days: part.days });
  }
  for (const { record } of plan.earned) await record();

  const sickChild = children.find((c) => c.code === 'SICK');
  const alChild = children.find((c) => c.code === 'ANNUAL');
  const uplChild = children.find((c) => c.code === 'UNPAID');
  // A single EL command event keyed on parentGroupId, alongside each child's own leave-request.submitted —
  // gives the audit trail / substrate one traceable EL submission. The day counts report the ACTUAL child
  // counts (paid segments floored to whole working-days, UNPAID carries the rest — H4). The consent stamp is
  // recorded here so the audit trail proves the unpaid days were elected.
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-request',
    aggregateId: parentGroupId,
    eventType: 'leave-request.emergency.submitted',
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: {
      employmentId: p.employmentId,
      reasonCategory: p.reasonCategory ?? 'other',
      ...(sickChild ? { sickChildId: sickChild.id } : {}),
      ...(alChild ? { alChildId: alChild.id } : {}),
      ...(uplChild ? { uplChildId: uplChild.id } : {}),
      sickDays: sickChild?.days ?? 0,
      alDays: alChild?.days ?? 0,
      uplDays: uplChild?.days ?? 0,
      startDate: p.startDate,
      endDate: p.endDate,
      ...(unpaidPart ? { unpaidConsent: true, unpaidConsentAt: consentAt!.toISOString() } : {}),
      // Override Leave Application (56910869): this EL submission was CONVERTED from another leave type by
      // an advance-notice rule, not chosen by the employee. Only present on the conversion path, so the
      // ordinary EL payload is byte-identical to before.
      ...(overrideAudit
        ? {
            leaveOverrideApplied: true,
            overrideTrigger: overrideAudit.trigger,
            overrideAction: overrideAudit.action,
            ...(overrideAudit.convertedBy ? { convertedBy: overrideAudit.convertedBy } : {}),
            ...(overrideAudit.consentAt ? { overrideConsentAt: overrideAudit.consentAt } : {}),
            convertedFromLeaveTypeId: overrideAudit.fromLeaveTypeId,
            convertedFromLeaveTypeName: overrideAudit.fromLeaveTypeName,
            advanceNoticeOverride: true,
            daysInAdvance: overrideAudit.daysInAdvance,
            minAdvanceDays: overrideAudit.minAdvanceDays,
            // 7daac043: the UNIT the two figures above are in — the same stamp every child's submitted event
            // carries. This is the ONE event the doc comment above promises an auditor can start from, so it
            // is exactly the event that must not leave "5" ambiguous between five calendar days and five
            // working ones. Conditional only so a pre-7daac043 audit object (no dayType) writes the payload
            // it always wrote.
            ...(overrideAudit.dayType ? { advanceNoticeDayType: overrideAudit.dayType } : {}),
          }
        : {}),
    },
  });

  // Keep `leaveRequestId` populated (the first paid child when present, else the UPL child) so the existing
  // action layer's destructure stays valid; `days` is the total covered span for parity with the ordinary path.
  const firstChildId = (sickChild ?? alChild ?? uplChild)!.id;
  return {
    leaveRequestId: firstChildId,
    days: plan.days,
    parentGroupId,
    children,
  };
}

/**
 * r79 0322 — resolve the approval chain a request WOULD run, from the assignment/template matrix ALONE.
 *
 * This is the single place that answers "is this request multi-step?". Until r79 that answer came from
 * `company.leave_multi_approval`: a template assignment only fired when the company flag was on, so the
 * flag and the assigned template could disagree and the flag always won. The flag is gone (the column
 * survives, unread — no migration); the resolved chain decides, exactly as the assignment screen implies.
 *
 * Returns the chain as resolved (the workflow the leave type chose, ba72bef2; else the first workflow of the ordered list that covers
 * the requester, 86f2a191; else the built-in direct_manager → hr_admin fallback) TOGETHER with the
 * requester's scoping attributes, so the one resolution serves both callers (the per-date-approval gate in
 * requestLeave and generateApprovalSteps below) and the two can never disagree about a request's shape.
 * Null only when the employment row is not visible.
 */
async function resolveRequestApprovalChain(tx: Tx, employmentId: string, leaveTypeId: string, days: number) {
  const subject = await readApprovalSubjectTx(tx, employmentId, leaveTypeId);
  if (!subject) return null;
  const { companyId, gradeGroupId, ownWorkflow, orderInUse, hiredOn, terminatedOn, ...attr } = subject;
  const employee = { companyId, gradeGroupId, ...attr, days };

  // 86f2a191 — THE WORKFLOWS AS ONE LIST. The first one, from the top, that covers the employee, after the leave type's own choice
  // (core/leave-workflow-order.ts). In an account that is not converted to the list yet, the lookups below decide as they did.
  const listed = orderInUse
    ? await resolveLeaveWorkflowDecisionTx(tx, { employmentId, employee, own: ownWorkflow, asOf: subjectAsOf(todayInKualaLumpur(), hiredOn, terminatedOn) })
    : null;

  // ba72bef2 — THE LEAVE TYPE'S OWN WORKFLOW COMES FIRST, for an employee it covers. It was read with the requester above, so a
  // leave type without a choice costs no statement and falls through to exactly the lookup below. Everything that needs a
  // request's approvers asks this function, so all of it follows the choice.
  //
  // 2B-2 / ADR-0071: the chain is data — resolve the most-specific matching rule for this request.
  //
  // r293 — `resolveApprovalDecision` rather than its `resolveApprovalChain` wrapper, because the admin
  // PREVIEW has to name WHERE the chain came from (a scoped rule, the org-wide default, or the built-in
  // fallback) and re-resolving to find that out would be a second ranking of the same rows over a
  // different attribute set. The chain below is that decision's own `levels` — the wrapper's whole body.
  //
  // d2736b4c part 2 — once the tenant's assignments were converted (leave_approval_rule_cutover), the leave type's
  // priority rules decide (tab 5): first rule that fits, then the organisation default, then the built-in chain.
  // Before that, `resolveLeaveRuleDecisionTx` answers null and leave_approval_policy routes exactly as before.
  const decision =
    listed?.decision ??
    leaveTypeWorkflowDecision(ownWorkflow, employee) ??
    (await resolveLeaveRuleDecisionTx(tx, { employmentId, companyId, leaveTypeId, days })) ??
    (await resolveApprovalDecision(tx, companyId, leaveTypeId, { ...attr, gradeGroupId, days }));
  // fda51b37 — `chain` is the steps the request runs: a sequential level counts once per step it compiles to, so the
  // per-date gate never treats a one-level template that needs two decisions as a single-approver request.
  return { companyId, chain: expandApprovalChain(decision.resolvedLevels).map((l) => l.kind), decision, attr, firstUseOf: listed?.firstUseOf ?? null };
}

/** The requester's company and current assignment, read together (d2736b4c: shared with the template
 *  preview, which resolves a draft chain for an employee without matching any rule). The optional grade
 *  group is unique per tenant and grade, so it does not multiply the requester's assignment rows.
 *  ba72bef2 — with the workflow the leave type chose, in the same statement; the preview of a draft has no leave type.
 *  86f2a191 — and with whether the workflows are one ordered list in this account. */
async function readApprovalSubjectTx(tx: Tx, employmentId: string, leaveTypeId: string | null = null) {
  const [subject] = await tx
    .select({
      companyId: company.id,
      gradeId: employment.gradeId,
      gradeGroupId: gradeGroupMember.gradeGroupId,
      departmentId: assignment.departmentId,
      positionId: assignment.positionId,
      employmentType: assignment.employmentType,
      businessUnitId: department.businessUnitId,
      ownWorkflow: leaveTypeWorkflowSql(leaveTypeId),
      orderInUse: LEAVE_WORKFLOW_ORDER_IN_USE,
      hiredOn: employment.hiredOn,
      terminatedOn: employment.terminatedOn,
    })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .leftJoin(
      assignment,
      and(
        eq(assignment.employmentId, employment.id),
        isNull(assignment.validTo),
        isNull(assignment.supersededAt),
      ),
    )
    .leftJoin(department, eq(department.id, assignment.departmentId))
    .leftJoin(gradeGroupMember, and(
      eq(gradeGroupMember.tenantId, employment.tenantId),
      eq(gradeGroupMember.gradeId, employment.gradeId),
    ))
    .where(eq(employment.id, employmentId))
    .limit(1);
  return subject ?? null;
}

/** r79 0322 — a request is MULTI-STEP when its resolved chain has two or more levels. One level is a
 *  single-approver request: it produces NO leave_approval_step rows, i.e. the existing whole-request
 *  decideLeave path (`/approvals` and the decide path route on `steps.length > 0`), NOT a one-element
 *  chain. Assigning a one-step template is therefore how a company keeps plain single-step approval.
 *  d2736b4c: still the LENGTH test (per-date eligibility), but whether steps are written is now
 *  requiresApprovalSteps — a one-level chain naming anyone other than the Direct Superior writes its step. */
export function isMultiStepChain(chain: readonly string[]): boolean {
  return chain.length > 1;
}

/** d2736b4c — whether a request's RESOLVED chain writes leave_approval_step rows, so that each level is
 *  decided only by the approver it names. Two or more levels always do (isMultiStepChain). A ONE-level chain
 *  now does too unless it is a plain Direct Superior level: the no-step path decides through the generic
 *  gate (the subject's administrative manager, a delegate or an HR admin), which is exactly what a plain
 *  Direct Superior level means, but would let the superior decide a level configured for, say, a selected
 *  employee or the department head. Like isMultiStepChain, it reads the chain BEFORE the drop rules.
 *  fda51b37: a sequential level is counted as the steps it compiles to (expandApprovalChain). */
export function requiresApprovalSteps(levels: readonly ApprovalLevel[]): boolean {
  const steps = expandApprovalChain(levels);
  if (steps.length !== 1) return steps.length > 1;
  return steps[0].kind !== 'direct_manager' || steps[0].alternates.length > 0;
}

/** r293 — the org facts the chain's DROP RULES consult, read once per request. Nothing else decides
 *  whether a level survives: `applyChainDropRules` is pure over this. */
export type ChainResolutionFacts = {
  /** The subject has a current ADMINISTRATIVE reporting line (direct_manager resolves to somebody). */
  hasManager: boolean;
  /** d2736b4c — who that line names (the preview shows the person). Optional so a hand-built fact set
   *  for the pure drop rule still type-checks; the drop rule reads only `hasManager`. */
  manager?: string | null;
  /** r293 phase 2 — the SECOND hop up the same administrative line (the direct manager's own manager),
   *  or null when either hop is missing. Null too when the second hop resolves back to the SUBJECT: a
   *  two-person reporting cycle would otherwise route the request to the person who raised it, and a
   *  level whose only approver is the requester is worse than a level that is skipped. */
  managerManager: string | null;
  /** bf9cab9e — everybody on that line, nearest first: [0] is `manager`, [1] is `managerManager`, up to the fifth. Optional
   *  for the same reason as `manager`; without it only the first two levels resolve. */
  superiors?: readonly string[];
  /** The subject's department's head employment id, or null when the department has no head set. */
  deptHead: string | null;
  /** The subject's business unit's head employment id, or null when the BU has no head set. */
  buHead: string | null;
  /**
   * r293 phase 3 — the FIXED approvers named by this chain that are no longer an ACTIVE employment,
   * by employment id. It is NOT a drop rule: a fixed level is never dropped (see applyChainDropRules),
   * and the plan promises the reporter a WARNING rather than a silent skip — dropping would quietly
   * weaken the chain an administrator deliberately configured. This is what the builder and the preview
   * warn from, and `isEmploymentEnded` (core/employment-status.ts) is the predicate, not a new rule.
   */
  endedFixedApprovers: readonly string[];
};

/** The drop reason of each superior level, first to fifth. */
const SUPERIOR_DROP_REASONS = ['no_manager', 'no_manager_manager', 'no_third_level_manager', 'no_fourth_level_manager', 'no_fifth_level_manager'] as const;
/** Why a level was dropped: the relationship that resolved to nobody. */
export type DropReason = (typeof SUPERIOR_DROP_REASONS)[number] | 'no_department_head' | 'no_business_unit_head';

/** r293 — one level of a resolved chain and whether it survives generation. `kept: false` is the DROP:
 *  the step is never written, and the request carries on to the next level rather than stalling. */
export type ResolvedChainLevel = {
  kind: string;
  /** r293 phase 3 — the NAMED approver for a fixed level; null for every relationship-resolved kind. */
  employmentId: string | null;
  /** r293 phase 3 — true when this level names a person who is no longer an active employment. The level
   *  is still KEPT: a fixed approver cannot be dropped, which is exactly why this has to be said out loud. */
  fixedApproverEnded: boolean;
  /** r293 phase 4 — the OTHER approvers who may clear this level, any ONE of whom is enough. Empty on a
   *  single-approver level, which is every level that existed before phase 4. */
  alternates: ApprovalApprover[];
  kept: boolean;
  /** Why it was dropped: the relationship that resolved to nobody. Null when kept. */
  droppedBecause: DropReason | null;
};

/** Read the subject's org facts. Runs in the caller's transaction, under the caller's RLS. */
async function resolveChainFacts(
  tx: Tx,
  employmentId: string,
  attr: { departmentId?: string | null; businessUnitId?: string | null } | null,
  /** The chain being resolved — needed only to check the FIXED approvers it names. */
  levels: readonly ApprovalLevel[] = [],
): Promise<ChainResolutionFacts> {
  // bf9cab9e — everybody a Direct Superior level can ask, in one statement. A level nobody holds is dropped (no dead step
  // that nobody can clear), and the employee is never on their own line, whatever the org chart says.
  const superiors = await leaveSuperiorsTx(tx, employmentId);

  // 6fadb036 (gap-close): head-kind steps route to an org-chart head. Resolve the subject's department and
  // business-unit heads once; a head step is DROPPED when its head is unset, mirroring the direct_manager
  // drop (no dead step nobody can clear). HR / HR Manager / Payroll / Custom Role steps are role-based and
  // are never dropped here — they resolve to role authority at decision time.
  let deptHead: string | null = null;
  if (attr?.departmentId) {
    const [d] = await tx
      .select({ head: department.headEmploymentId })
      .from(department)
      .where(eq(department.id, attr.departmentId))
      .limit(1);
    deptHead = d?.head ?? null;
  }
  let buHead: string | null = null;
  if (attr?.businessUnitId) {
    const [b] = await tx
      .select({ head: businessUnit.headEmploymentId })
      .from(businessUnit)
      .where(eq(businessUnit.id, attr.businessUnitId))
      .limit(1);
    buHead = b?.head ?? null;
  }
  // r293 phase 3 — which of the chain's NAMED approvers have left. Read once for the whole chain, and
  // through `isEmploymentEnded` so the warning agrees with the status every screen shows rather than
  // inventing a second definition of "gone".
  const named = [
    ...new Set(
      levels
        .flatMap((l) => approversOf(l))
        .filter((a) => a.employmentId)
        .map((a) => a.employmentId as string),
    ),
  ];
  let endedFixedApprovers: string[] = [];
  if (named.length) {
    const rows = await tx
      .select({
        id: employment.id,
        terminatedOn: employment.terminatedOn,
        resignationDate: employment.resignationDate,
        lastWorkingDate: employment.lastWorkingDate,
        blacklistedAt: employment.blacklistedAt,
      })
      .from(employment)
      .where(inArray(employment.id, named));
    const seen = new Set(rows.map((r) => r.id));
    endedFixedApprovers = [
      // An id this transaction cannot see AT ALL is treated as ended: the approver either no longer
      // exists or is outside the reader's tenant, and in both cases the chain is pointing at nobody.
      ...named.filter((id) => !seen.has(id)),
      ...rows.filter((r) => isEmploymentEnded(r)).map((r) => r.id),
    ];
  }
  return { hasManager: superiors.length > 0, manager: superiors[0] ?? null, managerManager: superiors[1] ?? null, superiors, deptHead, buHead, endedFixedApprovers };
}

/** d2736b4c — the CC people of a request's routing: the winning template's CC sources (the rule's
 *  template, or the org-wide default; the built-in chain and a rule's own levels have none), resolved
 *  against the subject's org data now and frozen on the request. The subject is never copied on their own
 *  request; a Direct Superior source with no superior resolves to nobody. */
export function resolveLeaveCcSources(sources: readonly LeaveCcSource[], subjectEmploymentId: string, managerEmploymentId: string | null): LeaveCcRecipient[] {
  const out: LeaveCcRecipient[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    const employmentId = source.kind === 'direct_manager' ? managerEmploymentId : source.employmentId;
    if (!employmentId || employmentId === subjectEmploymentId || seen.has(employmentId)) continue;
    seen.add(employmentId);
    out.push({ source: source.kind, employmentId });
  }
  return out;
}

async function readDecisionCcSourcesTx(tx: Tx, decision: ApprovalDecision): Promise<LeaveCcSource[]> {
  // d2736b4c part 2 — a priority-rule decision names its template; read its CC directly. ba72bef2 — so does a leave type's choice.
  if (decision.templateId) {
    const [row] = await tx
      .select({ cc: leaveApprovalTemplate.cc })
      .from(leaveApprovalTemplate)
      .where(and(eq(leaveApprovalTemplate.id, decision.templateId), eq(leaveApprovalTemplate.active, true)))
      .limit(1);
    return storedLeaveCcSources(row?.cc);
  }
  if (decision.templateId === null) return [];
  if (decision.source === 'rule' && decision.ruleId) {
    const [row] = await tx
      .select({ cc: leaveApprovalTemplate.cc })
      .from(leaveApprovalPolicy)
      .innerJoin(leaveApprovalTemplate, and(eq(leaveApprovalTemplate.id, leaveApprovalPolicy.templateId), eq(leaveApprovalTemplate.active, true)))
      .where(eq(leaveApprovalPolicy.id, decision.ruleId))
      .limit(1);
    return storedLeaveCcSources(row?.cc);
  }
  if (decision.source === 'tenant-default') {
    const [row] = await tx
      .select({ cc: leaveApprovalTemplate.cc })
      .from(leaveApprovalTemplate)
      .where(and(eq(leaveApprovalTemplate.isTenantDefault, true), eq(leaveApprovalTemplate.active, true)))
      .limit(1);
    return storedLeaveCcSources(row?.cc);
  }
  return [];
}

async function resolveRequestCcTx(tx: Tx, employmentId: string, decision: ApprovalDecision): Promise<LeaveCcRecipient[]> {
  const sources = await readDecisionCcSourcesTx(tx, decision);
  if (!sources.length) return [];
  // The walk the chain facts read, so "Direct Superior" is the same person in both.
  const [manager] = sources.some((x) => x.kind === 'direct_manager') ? await leaveSuperiorsTx(tx, employmentId) : [];
  return resolveLeaveCcSources(sources, employmentId, manager ?? null);
}

/** Who holds this superior level for the employee the facts were read for, or null. */
function superiorAt(facts: ChainResolutionFacts, depth: number): string | null {
  return facts.superiors?.[depth - 1] ?? (depth === 1 ? facts.manager ?? null : depth === 2 ? facts.managerManager : null);
}

/**
 * r293 — THE DROP RULE, extracted so generation and the admin PREVIEW cannot disagree.
 *
 * This filter used to live inline in `generateApprovalSteps`, which is why nothing could show an
 * administrator that a level would be skipped. r285 is what that costs: `department_head` and
 * `business_unit_head` silently skipped for every request on the customer's tenant because no department
 * or BU had a head set, and no screen said so. The preview on the Approval Workflow screen runs THIS
 * function over THESE facts — not a sketch of them.
 *
 * Pure. The kinds it can drop are `DROPPABLE_LEVEL_KINDS` (core/leave-approval-policy.ts) and
 * `test/r293-approval-builder.test.ts` pins the two in step across the files.
 */
/** Does this ONE approver resolve to somebody? The kind-by-kind drop rule, over a single approver. */
function approverResolves(a: ApprovalApprover, facts: ChainResolutionFacts): DropReason | null {
  const depth = superiorDepthOf(a.kind);
  if (depth !== null && !(depth === 1 ? facts.hasManager : superiorAt(facts, depth))) return SUPERIOR_DROP_REASONS[depth - 1];
  if (a.kind === 'department_head' && !facts.deptHead) return 'no_department_head';
  if (a.kind === 'business_unit_head' && !facts.buHead) return 'no_business_unit_head';
  return null;
}

/** The employment this ONE approver is, for the employee the facts were read for; null for a role, or for nobody. */
function approverPerson(a: ApprovalApprover, facts: ChainResolutionFacts): string | null {
  if (a.employmentId) return a.employmentId;
  const depth = superiorDepthOf(a.kind);
  if (depth !== null) return superiorAt(facts, depth);
  switch (a.kind) {
    case 'department_head': return facts.deptHead;
    case 'business_unit_head': return facts.buHead;
    default: return null;
  }
}

export function applyChainDropRules(
  chain: readonly ApprovalLevel[],
  facts: ChainResolutionFacts,
): ResolvedChainLevel[] {
  return chain.map((level) => {
    const { kind, employmentId } = level;
    // r293 phase 3 — THE ASYMMETRY, stated once and in the only place that can act on it. A FIXED level
    // is returned KEPT unconditionally, even when the person it names has left: there is no relationship
    // to resolve to nobody, so there is nothing to drop. The flag below is what the builder and the
    // preview warn from. Dropping instead would silently remove an approval an administrator deliberately
    // put in the chain, and the plan promises the reporter a warning, not a skip.
    const fixedApproverEnded = !!employmentId && facts.endedFixedApprovers.includes(employmentId);
    const base = {
      kind,
      employmentId: employmentId ?? null,
      alternates: level.alternates,
      fixedApproverEnded,
    };
    // r293 phase 4 — an ANY-ONE level is dropped only when EVERY one of its approvers resolves to
    // nobody. One surviving approver is the whole point: "Direct manager OR Sarah" must still run for an
    // employee with no manager, because Sarah is there. The drop reason reported is the PRIMARY
    // approver's, which is the one the level is named after on every screen.
    const reasons = approversOf(level).map((a) => approverResolves(a, facts));
    if (reasons.every((r) => r !== null)) {
      return { ...base, kept: false, droppedBecause: reasons[0] };
    }
    return { ...base, kept: true, droppedBecause: null };
  });
}

/**
 * Every step a resolved chain has for this employee, kept or skipped, with the facts that decided it: the one place where
 * the levels, the facts and the drop rule are put together. Submission writes the kept ones; the Approval Workflow preview
 * and the approvers on the leave form (4ba2e127) read the same answer.
 *
 * fda51b37 — a sequential level becomes consecutive plain steps FIRST, so the drop rule skips one source (or, for Everyone
 * Needs to Approve, one approver) that resolves to nobody and keeps the others.
 *
 * bf9cab9e — `places[i]` is the level step i belongs to, and whether that level asks all its people at once.
 */
async function resolveChainStepsTx(
  tx: Tx,
  employmentId: string,
  resolved: NonNullable<Awaited<ReturnType<typeof resolveRequestApprovalChain>>>,
): Promise<{ levels: ResolvedChainLevel[]; places: ApprovalStepPlace[]; facts: ChainResolutionFacts }> {
  const { resolvedLevels } = resolved.decision;
  const facts = await resolveChainFacts(tx, employmentId, resolved.attr, resolvedLevels);
  return { levels: applyChainDropRules(expandApprovalChain(resolvedLevels), facts), places: placeApprovalSteps(resolvedLevels), facts };
}

/** r293 — what the Approval Workflow builder's PREVIEW shows: the chain a real employee's request would
 *  actually run, resolved against today's org chart, with the dropped levels named rather than hidden. */
export type ApprovalChainPreview = {
  /** Every level of the RESOLVED template chain, in order, kept or dropped. */
  levels: ResolvedChainLevel[];
  /** Where the chain came from: the leave type's own workflow, a workflow of the ordered list, a scoped rule, the org-wide default
   *  template, or the built-in fallback. */
  source: ApprovalDecisionSource;
  /** The winning rule's id when `source === 'rule'`. */
  ruleId: string | null;
  /** True when the surviving chain is multi-step and so writes leave_approval_step rows. A one-level
   *  survivor is the single-approver path (no step rows) — see requiresApprovalSteps (d2736b4c: a one-level chain other than a plain Direct Superior also writes its step). */
  multiStep: boolean;
  facts: ChainResolutionFacts;
};

/**
 * r293 — resolve, for a REAL employee and leave type, the approval chain their request would take today.
 *
 * Deliberately built from the same two pieces the submission path uses — `resolveRequestApprovalChain`
 * (the one matcher) and `applyChainDropRules` (the one drop rule) — so the preview cannot drift from what
 * `generateApprovalSteps` will actually write. A preview with a ranking or a drop rule of its own would be
 * a second source of truth about who approves, which is the exact defect this screen exists to expose.
 *
 * Read-only: no rows are written, nothing is snapshotted. `days` defaults to 1 so a day-range-scoped rule
 * participates the way a one-day request would; callers that care pass the span they mean.
 */
export async function previewApprovalChain(
  ctx: SessionContext,
  p: { employmentId: string; leaveTypeId: string; days?: number },
): Promise<ApprovalChainPreview | null> {
  return withTenant(ctx, async (tx) => {
    const days = p.days ?? 1;
    const resolved = await resolveRequestApprovalChain(tx, p.employmentId, p.leaveTypeId, days);
    if (!resolved) return null;
    // fda51b37 — the steps the request would run, as prepareApprovalSteps writes them.
    const { levels, facts } = await resolveChainStepsTx(tx, p.employmentId, resolved);
    return {
      levels,
      source: resolved.decision.source,
      ruleId: resolved.decision.ruleId,
      // The gate generateApprovalSteps applies: it branches on the RESOLVED chain BEFORE the drop rules,
      // so a two-level template whose manager level is dropped still takes the multi-step path (one step
      // row) rather than collapsing to the single-approver path.
      multiStep: requiresApprovalSteps(resolved.decision.resolvedLevels),
      facts,
    };
  });
}

/** d2736b4c — one person the template preview names. */
export type ApprovalPreviewPerson = { employmentId: string; name: string; employeeCode?: string | null; ended: boolean };
/** fda51b37 — one approver of a previewed level: the person it resolves to for this employee (null for a role, or for
 *  somebody the reader cannot see), or why it resolves to nobody. */
export type ApprovalPreviewApprover = { kind: ApprovalApprover['kind']; person: ApprovalPreviewPerson | null; droppedBecause: DropReason | null };
/** d2736b4c — what the template page's Preview shows for one employee: each level with the person it
 *  would go to (null for a role level, which any holder of the role may clear), the skipped levels with
 *  the reason, and who would be copied. */
export type ApprovalTemplatePreview = {
  levels: (ResolvedChainLevel & {
    approvers: ApprovalPreviewApprover[];
    /** fda51b37 — how the level decides, its sources in order, and how many steps it adds for this employee. */
    mode: 'any_one' | 'all_required';
    sequential: boolean;
    sources: ApprovalPreviewApprover[][];
    steps: number;
  })[];
  cc: { source: LeaveCcRecipient['source']; person: ApprovalPreviewPerson }[];
  /** A Direct Superior CC source that resolves to nobody for this employee. */
  ccWithoutSuperior: boolean;
  multiStep: boolean;
};

/**
 * d2736b4c — resolve a DRAFT template (levels and CC, as on the form) for one real employee, through the
 * SAME facts and drop rule the submission path uses. Read-only; no rule matching, because the question is
 * "what would THIS template do for them", not "which template do they get".
 */
export async function previewApprovalTemplate(
  ctx: SessionContext,
  p: { employmentId: string; levels: readonly ApprovalLevel[]; cc: readonly LeaveCcSource[] },
): Promise<ApprovalTemplatePreview | null> {
  return withTenant(ctx, (tx) => previewApprovalTemplateTx(tx, p));
}

async function previewApprovalTemplateTx(
  tx: Tx,
  p: { employmentId: string; levels: readonly ApprovalLevel[]; cc: readonly LeaveCcSource[] },
): Promise<ApprovalTemplatePreview | null> {
  {
    const subject = await readApprovalSubjectTx(tx, p.employmentId);
    if (!subject) return null;
    const facts = await resolveChainFacts(tx, p.employmentId, subject, p.levels);
    const resolved = applyChainDropRules(p.levels, facts);
    const personFor = (a: ApprovalApprover) => approverPerson(a, facts);
    const cc = resolveLeaveCcSources(p.cc, p.employmentId, facts.manager ?? null);
    // applyChainDropRules keeps order and length, so level i of the result is level i of the draft.
    const ids = [...new Set([...p.levels.flatMap((l) => approversOf(l).map(personFor)), ...cc.map((c) => c.employmentId)]
      .filter((x): x is string => !!x))];
    const rows = ids.length
      ? await tx
          .select({
            id: employment.id, name: person.fullName, employeeCode: employment.employeeCode, terminatedOn: employment.terminatedOn,
            resignationDate: employment.resignationDate, lastWorkingDate: employment.lastWorkingDate, blacklistedAt: employment.blacklistedAt,
          })
          .from(employment)
          .innerJoin(person, eq(person.id, employment.personId))
          .where(inArray(employment.id, ids))
      : [];
    const people = new Map(rows.map((r) => [r.id, { employmentId: r.id, name: r.name, employeeCode: r.employeeCode, ended: isEmploymentEnded(r) }]));
    // An id this admin cannot read is shown as unavailable rather than guessed at.
    const named = (id: string | null) => (id ? people.get(id) ?? null : null);
    const previewed = (a: ApprovalApprover): ApprovalPreviewApprover => ({ kind: a.kind, person: named(personFor(a)), droppedBecause: approverResolves(a, facts) });
    return {
      levels: resolved.map((l, i) => {
        const level = p.levels[i];
        return {
          ...l,
          approvers: approversOf(level).map(previewed),
          mode: level.mode ?? 'any_one',
          sequential: !!level.sequentialSources && !isAskedTogether(level),
          sources: approvalSourcesOf(level).map((source) => source.map(previewed)),
          steps: applyChainDropRules(expandLevelToSteps(level), facts).filter((step) => step.kept).length,
        };
      }),
      cc: cc.flatMap((c) => { const person = people.get(c.employmentId); return person ? [{ source: c.source, person }] : []; }),
      ccWithoutSuperior: p.cc.some((x) => x.kind === 'direct_manager') && !facts.manager,
      multiStep: requiresApprovalSteps(p.levels),
    };
  }
}

/** d2736b4c part 2 — tab 5 "Test an employee": which rule a request of this employee, leave type and day count would
 *  follow, and who would approve and be copied — through the SAME resolver and CC read as submission, then the
 *  template preview above. Read-only. */
export type LeaveTypeApprovalTest = {
  source: ApprovalDecisionSource;
  /** The winning rule's lineage when a priority rule decided (null before the conversion, or for "Everyone else"). */
  ruleId: string | null;
  templateId: string | null;
  preview: ApprovalTemplatePreview;
};
export async function previewLeaveTypeApproval(
  ctx: SessionContext,
  p: { employmentId: string; leaveTypeId: string; days: number },
): Promise<LeaveTypeApprovalTest | null> {
  return withTenant(ctx, async (tx) => {
    const resolved = await resolveRequestApprovalChain(tx, p.employmentId, p.leaveTypeId, p.days);
    if (!resolved) return null;
    const cc = await readDecisionCcSourcesTx(tx, resolved.decision);
    const preview = await previewApprovalTemplateTx(tx, { employmentId: p.employmentId, levels: resolved.decision.resolvedLevels, cc });
    if (!preview) return null;
    return { source: resolved.decision.source, ruleId: resolved.decision.ruleId, templateId: resolved.decision.templateId ?? null, preview };
  }, { readOnlySnapshot: true });
}

/** 4ba2e127 — one application of the answer, before its leave type's name is put in the reader's language. */
export type LeaveSubmissionFlowPart = Omit<LeaveFlowPart, 'heading'> & {
  leaveTypeName: string;
  leaveTypeI18n: Record<string, { name: string }> | null;
  days: number;
};
export type LeaveSubmissionFlow = { state: 'dates_needed' } | { state: 'flow'; parts: LeaveSubmissionFlowPart[] };

/**
 * 4ba2e127 — WHO WOULD APPROVE this application, for the leave form, before it is submitted.
 *
 * It decides nothing of its own. The subject is authorised as requestLeave authorises it; the leave type an application is
 * filed as, and the parts Emergency Leave is split into, come from the functions the submission calls
 * (submittedLeaveTypeTx, planEmergencyLeavePartsTx); the levels come from
 * resolveRequestApprovalChain, requiresApprovalSteps and resolveChainStepsTx, which write the steps. Nothing is stored: the
 * submission works it all out again, and an administrator may have changed a workflow in between.
 *
 * NULL is the one answer for everything that is not shown: an employee who does not exist, one the caller may not apply for,
 * a leave type that is gone. The caller cannot tell them apart. `requestOnBehalf` is the Request on Behalf page, whose own
 * check (core/leave-on-behalf.ts) is asked as well, as its submission asks it.
 *
 * READ COST. One read-only snapshot and no Access lock. The statements do not grow with the levels of a workflow: the
 * reporting line, the heads and the names are one statement each. Emergency Leave has at most three parts.
 */
export async function leaveSubmissionApprovalFlow(
  ctx: SessionContext,
  input: LeaveApprovalFlowQuestion & { today?: string },
  options: { requestOnBehalf?: boolean } = {},
): Promise<LeaveSubmissionFlow | null> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(input.employmentId) || !uuid.test(input.leaveTypeId)) return null;
  return withTenant(ctx, async (tx) => {
    const { employmentId } = input;
    const [subject] = await tx.select({ personId: employment.personId, companyId: employment.companyId })
      .from(employment).where(eq(employment.id, employmentId)).limit(1);
    if (!subject) return null;
    // The two conditions of requestLeave's on-behalf gate, in its order.
    const isSelfSubject = ctx.personId != null && ctx.personId === subject.personId;
    if (!isSelfSubject && !(await resolveApplyOnBehalfTx(tx, ctx, subject.companyId))) return null;
    if (options.requestOnBehalf && !(await leaveOnBehalfPersonTx(tx, ctx, 'request', employmentId))) return null;

    const lt = await readLeaveTypeForRequestTx(tx, eq(leaveType.id, input.leaveTypeId));
    if (!lt || lt.archivedAt != null) return null;
    const applications = await submissionApplicationsTx(tx, ctx, lt, input);
    if (applications === null) return null;
    if (!applications.length) return { state: 'dates_needed' };

    const planned: { application: SubmissionApplication; levels: SubmissionStep[][]; skipped: string[] }[] = [];
    for (const application of applications) { // one, or the two or three of a split Emergency Leave
      const resolved = await resolveRequestApprovalChain(tx, employmentId, application.leaveTypeId, application.days);
      if (!resolved) return null;
      const { levels, places, facts } = await resolveChainStepsTx(tx, employmentId, resolved);
      // The gate prepareApprovalSteps applies, before the drop rule.
      const written = requiresApprovalSteps(resolved.decision.resolvedLevels)
        ? levels.flatMap((level, i) => (level.kept ? [{ level, stepIndex: i, status: 'pending', ...places[i] }] : [])) : [];
      planned.push({
        application,
        levels: written.length
          // bf9cab9e — the steps of a level that asks everybody at once are one level on the form.
          ? leaveStepLevels(written).map((steps) => steps.map(({ level }) => approversOf(level as ApprovalLevel)
              .filter((approver) => approverResolves(approver, facts) === null)
              .map((approver) => ({ kind: approver.kind, person: approverPerson(approver, facts) }))))
          // An application without steps is decided by the employee's superior or by HR (core/approvals.ts assertCanDecide).
          // Where nobody is recorded as the superior, HR decides it.
          : [[[facts.manager ? { kind: 'direct_manager', person: facts.manager } : { kind: 'hr_admin', person: null }]]],
        skipped: [...new Set(levels.filter((level) => !level.kept)
          .flatMap((level) => approversOf(level as ApprovalLevel).map((approver) => approver.kind as string)))],
      });
    }

    const people = await leaveSubmissionApproversTx(tx, employmentId,
      planned.flatMap((part) => part.levels.flat(2).flatMap((approver) => approver.person ?? [])));
    const parts = planned.map(({ application, levels, skipped }): LeaveSubmissionFlowPart => ({
      leaveTypeName: application.name,
      leaveTypeI18n: application.i18n,
      days: application.days,
      levels: levels.map((steps) => {
        const approvers = shownApprovers(steps, people);
        return steps.length > 1 && approvers.length > 1 ? { approvers, everyone: true } : { approvers };
      }),
      skipped,
    }));
    // The applications of one Emergency Leave usually have the same approvers, and are then shown once.
    const sameApprovers = parts.every((part) => JSON.stringify([part.levels, part.skipped]) === JSON.stringify([parts[0].levels, parts[0].skipped]));
    return { state: 'flow', parts: sameApprovers ? parts.slice(0, 1) : parts };
  }, { readOnlySnapshot: true });
}

/** The approvers of one step who exist for this employee, each with the employment it is (null: a role). */
type SubmissionStep = { kind: ApprovalApprover['kind']; person: string | null }[];
type SubmissionApplication = { leaveTypeId: string; name: string; i18n: Record<string, { name: string }> | null; days: number };

/**
 * 4ba2e127 — the applications this submission would be filed as: one, or the parts Emergency Leave is split into. An empty
 * list means that the answer depends on dates the form does not have yet; null, that the submission would refuse it.
 */
async function submissionApplicationsTx(
  tx: Tx,
  ctx: SessionContext,
  lt: LeaveTypeRequestRow,
  input: LeaveApprovalFlowQuestion & { today?: string },
): Promise<SubmissionApplication[] | null> {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;
  const { employmentId, durationType, halfDayEdge } = input;
  const span = input.startDate && input.endDate && isoDate.test(input.startDate) && isoDate.test(input.endDate) && input.startDate <= input.endDate
    ? { startDate: input.startDate, endDate: input.endDate } : null;
  const today = input.today ?? todayInKualaLumpur();

  // Too little notice, where HR's setting submits the application as Emergency Leave (559b2b0e), for whoever applies.
  const conversion = span ? (await submittedLeaveTypeTx(tx, lt, { employmentId, startDate: span.startDate, today })).conversion : null;
  if (conversion && !conversion.target) return null;
  const filedAs = conversion?.target ?? lt;
  const splits = leaveTypeIs(filedAs, 'emergency') && filedAs.balanceSourceTypeId == null;

  if (splits) {
    if (!span) return [];
    if (durationType !== 'full_day' || halfDayEdge) return null;
    const { parts } = await planEmergencyLeavePartsTx(tx, ctx, {
      employmentId, ...span, reasonCategory: isEmergencyReasonCategory(input.reasonCategory) ? input.reasonCategory : undefined, today,
    }, false);
    return parts.map((part) => ({ leaveTypeId: part.typeId, name: part.name, i18n: part.i18n, days: part.days }));
  }

  // The days were counted for the leave type on the form. Filed as another type, they are counted by that type's rules.
  const days = filedAs !== lt && span
    ? (await previewLeaveDeduction(ctx, { ...input, ...span, leaveTypeId: filedAs.id, today }, tx)).days
    : submissionFlowDays(input);
  return [{ leaveTypeId: filedAs.id, name: filedAs.name, i18n: null, days: days > 0 ? days : 1 }];
}

/** The day count a workflow's day range is matched on: the form's own count, or one day while there is none. */
function submissionFlowDays(input: LeaveApprovalFlowQuestion): number {
  if (input.durationType === 'half_day_am' || input.durationType === 'half_day_pm') return 0.5;
  if (input.durationType === 'hourly') {
    try {
      return hourlyLeaveDays(hourlyLeaveWindow({ fromTime: input.fromTime, toTime: input.toTime }).hours);
    } catch {
      return 1; // From and To are not both entered yet, or not in order
    }
  }
  return typeof input.days === 'number' && Number.isFinite(input.days) && input.days > 0 ? input.days : 1;
}

type SubmissionApprover = { full_name: string | null; employee_code: string | null; position_title: string | null };

/** 4ba2e127 — the names behind the approvers, from app.leave_submission_approvers (migration 10870), which answers only for
 *  people who can really be asked about this employee and only to somebody who may apply for them. A person the resolver
 *  found and the function does not know means the two disagree: the form is then told that it cannot show the approvers. */
async function leaveSubmissionApproversTx(tx: Tx, employmentId: string, ids: string[]): Promise<Map<string, SubmissionApprover>> {
  const asked = [...new Set(ids)];
  if (!asked.length) return new Map();
  const rows = await tx.execute<SubmissionApprover & { employment_id: string }>(sql`select a.employment_id,a.full_name,a.employee_code,a.position_title
    from app.leave_submission_approvers(${employmentId}::uuid,array[${sql.join(asked.map((id) => sql`${id}::uuid`), sql`,`)}]) a`);
  const people = new Map([...rows].map((row) => [row.employment_id, row]));
  if (asked.some((id) => !people.has(id))) throw new Error('An approver of this application cannot be named');
  return people;
}

/** What the form shows for one level: each person or role once. Somebody who cannot act is left out while another approver
 *  of their step can; when nobody else can, the level says that its approver is not available. A level has one step, or,
 *  where everybody in it is asked at once, one step for each of them. */
function shownApprovers(steps: readonly SubmissionStep[], people: ReadonlyMap<string, SubmissionApprover>): LeaveFlowApprover[] {
  const shown = new Map<string, LeaveFlowApprover>();
  for (const step of steps) {
    let somebody = false;
    for (const approver of step) {
      const found = approver.person === null ? null : people.get(approver.person);
      if (approver.person === null) shown.set(approver.kind, { type: 'role', role: approver.kind as LeaveFlowRole });
      else if (found?.full_name) shown.set(approver.person, { type: 'person', name: found.full_name, employeeCode: found.employee_code, position: found.position_title });
      else continue;
      somebody = true;
    }
    if (!somebody) shown.set('unavailable', { type: 'unavailable' });
  }
  return [...shown.values()];
}

/** Generate the approval chain for a new request whose resolved chain is multi-step (r79 0322 — the
 *  resolved chain's own step count is the gate; `company.leave_multi_approval` no longer takes part).
 *  2B-1 chain is fixed: direct manager (when one exists) then HR. 2B-2 made it configurable per
 *  company/leave-type; ADR-0071 makes it a SCOPED RULE MATRIX resolved against the requester's CURRENT
 *  assignment attributes + day count. `days` is the request's leave-day count — the fractional
 *  day-equivalent for hourly/partial requests (ADR-0071 1(h)), so an hourly request still participates in
 *  day-range matching. The generated steps are snapshotted here at submission time and NEVER re-resolved
 *  (ADR-0071 1(g)) — editing/archiving a rule later cannot change a pending request's routing. */
async function prepareApprovalSteps(
  tx: Tx,
  tenantId: string,
  leaveRequestId: string,
  employmentId: string,
  leaveTypeId: string,
  days: number,
  preResolved?: Awaited<ReturnType<typeof resolveRequestApprovalChain>>,
): Promise<{ steps: (typeof leaveApprovalStep.$inferInsert)[]; cc: LeaveCcRecipient[] }> {
  const resolved = preResolved === undefined
    ? await resolveRequestApprovalChain(tx, employmentId, leaveTypeId, days)
    : preResolved;
  if (!resolved) return { steps: [], cc: [] };
  // 86f2a191 — a workflow that has decided an application is archived when HR no longer wants it, never deleted.
  if (resolved.firstUseOf) await recordLeaveWorkflowUseTx(tx, { tenantId, workflowId: resolved.firstUseOf });
  // d2736b4c — the CC people come from the SAME resolution as the steps, so they cannot disagree.
  const cc = await resolveRequestCcTx(tx, employmentId, resolved.decision);
  // The gate. Branching on the chain BEFORE the drop rules below is deliberate: a two-step template whose
  // manager step is dropped (no reporting line) has always produced ONE step row, and still does. Only a
  // chain that is one level BY CONFIGURATION collapses to the single-approver path.
  if (!requiresApprovalSteps(resolved.decision.resolvedLevels)) return { steps: [], cc };

  const { levels, places } = await resolveChainStepsTx(tx, employmentId, resolved);
  const kept = levels.flatMap((level, i) => (level.kept ? [{ level, place: places[i] }] : []));
  // r293 phase 3 — the kind and the named approver are written TOGETHER, from one sanitised level.
  // That pairing is the invariant migration 0467 deliberately does not put in a check constraint, and
  // this is the single writer it is enforced in.
  return { cc, steps: kept.map(({ level, place }, stepIndex) => ({
    tenantId,
    leaveRequestId,
    subjectEmploymentId: employmentId,
    stepIndex,
    // bf9cab9e — the level the step belongs to, and whether that level asks all its people at once. Snapshotted here like
    // the approver, so a later change of the workflow does not touch a request that already waits.
    levelIndex: place.levelIndex,
    openTogether: place.openTogether,
    approverKind: level.kind,
    approverEmploymentId: level.employmentId,
    // r293 phase 4 — NULL, not [], when the level has one approver: "no alternates" and "an empty list
    // of alternates" must not be two different values in the column, and NULL is what every row written
    // before this migration holds.
    approverAlternates: level.alternates.length
      ? level.alternates.map((a) => (a.employmentId ? { kind: a.kind, employmentId: a.employmentId } : a.kind))
      : null,
  })) };
}

/** Attach a supporting document to a pending leave request (2A-2). employment_id is denormalized from
 *  the request so the attachment's RLS matches the request (subject + manager + admin). */
export async function addLeaveAttachment(
  ctx: SessionContext,
  p: { leaveRequestId: string; fileName: string; mimeType: string; content: Buffer },
): Promise<{ id: string }> {
  return withTenant(ctx, tx => addLeaveAttachmentTx(tx, ctx, p));
}

async function addLeaveAttachmentTx(tx: Tx, ctx: SessionContext, p: { leaveRequestId: string; fileName: string; mimeType: string; content: Buffer }): Promise<{ id: string }> {
    if (p.content.byteLength === 0) throw new Error('Empty file');
    // Doc-config: join the type to read its mime/size rule. The /me flow already validated upstream (so
    // a bad file never created an orphan request); this is defence-in-depth for any other caller and
    // replaces the previously hard-coded 10 MB ceiling with the type's configured limit.
    const [req] = await tx
      .select({
        employmentId: leaveRequest.employmentId,
        status: leaveRequest.status,
        allowedMimeTypes: leaveType.allowedMimeTypes,
        maxDocBytes: leaveType.maxDocBytes,
      })
      .from(leaveRequest)
      .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
      .where(eq(leaveRequest.id, p.leaveRequestId))
      .limit(1);
    if (!req) throw new Error('leave request not found (or not visible)');
    if (req.status !== 'pending') throw new Error('Documents can only be added while the request is pending');
    validateLeaveDocument(
      { allowedMimeTypes: req.allowedMimeTypes, maxDocBytes: req.maxDocBytes },
      { mimeType: p.mimeType, sizeBytes: p.content.byteLength },
    );
    const [row] = await tx
      .insert(leaveRequestAttachment)
      .values({
        tenantId: ctx.tenantId,
        leaveRequestId: p.leaveRequestId,
        employmentId: req.employmentId,
        content: p.content,
        fileName: p.fileName,
        mimeType: p.mimeType,
        sizeBytes: p.content.byteLength,
        uploadedByUserId: ctx.userId ?? null,
      })
      .returning({ id: leaveRequestAttachment.id });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-request',
      aggregateId: p.leaveRequestId,
      eventType: 'leave-request.document.attached',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { fileName: p.fileName, sizeBytes: p.content.byteLength },
    });
    return { id: row.id };
}

/**
 * c507f512 — copy the newest attachment of the application being resubmitted onto the new one, inside the database: its
 * contents and its name (it can be a medical document) never pass through this process, a statement's parameters, a log
 * or an error. The copy carries the same employment, which is what the row policy of leave_request_attachment reads, so
 * exactly the people who can open the original can open the copy. The original row is only read.
 */
async function copyLeaveAttachmentTx(tx: Tx, ctx: SessionContext, p: { leaveRequestId: string; fromLeaveRequestId: string; attachmentId: string }): Promise<void> {
  const [req] = await tx
    .select({ employmentId: leaveRequest.employmentId, allowedMimeTypes: leaveType.allowedMimeTypes, maxDocBytes: leaveType.maxDocBytes })
    .from(leaveRequest)
    .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
    .where(eq(leaveRequest.id, p.leaveRequestId))
    .limit(1);
  const rows = req ? await tx.execute<{ mime_type: string; size_bytes: number }>(sql`
    insert into leave_request_attachment (tenant_id, leave_request_id, employment_id, content, file_name, mime_type, size_bytes, uploaded_by_user_id)
    select a.tenant_id, ${p.leaveRequestId}::uuid, a.employment_id, a.content, a.file_name, a.mime_type, octet_length(a.content), ${ctx.userId ?? null}::uuid
      from leave_request_attachment a
     where a.id = ${p.attachmentId}::uuid and a.leave_request_id = ${p.fromLeaveRequestId}::uuid and a.employment_id = ${req.employmentId}::uuid
    returning mime_type, size_bytes`) : [];
  const [copy] = Array.from(rows);
  if (!req || !copy) throw new LeaveResubmissionRefusedError('document_changed');
  // Judged by the type the application ended up with: an HR rule may have changed it since the first check.
  validateLeaveDocument(req, { mimeType: copy.mime_type, sizeBytes: Number(copy.size_bytes) });
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-request',
    aggregateId: p.leaveRequestId,
    eventType: 'leave-request.document.attached',
    actor: actorOf(ctx),
    subjectEmploymentId: req.employmentId,
    payload: { copiedFromRequestId: p.fromLeaveRequestId, sizeBytes: Number(copy.size_bytes) },
  });
}

/** Stream a leave request's supporting document. Runs under RLS (subject + manager + admin). */
export async function getLeaveAttachment(
  ctx: SessionContext,
  leaveRequestId: string,
): Promise<{ content: Buffer; fileName: string; mimeType: string } | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        content: leaveRequestAttachment.content,
        fileName: leaveRequestAttachment.fileName,
        mimeType: leaveRequestAttachment.mimeType,
      })
      .from(leaveRequestAttachment)
      .where(eq(leaveRequestAttachment.leaveRequestId, leaveRequestId))
      .orderBy(desc(leaveRequestAttachment.createdAt))
      .limit(1);
    return row ? { content: row.content as Buffer, fileName: row.fileName, mimeType: row.mimeType } : null;
  });
}

/** r301 (83511d3b) — the two leave decisions an approval step can belong to, as delegation task types. */
type LeaveDecisionTaskType = 'leave.application' | 'leave.cancellation';

/** Only HR of the employee's company (hr_admin / super_admin, given for it or group-wide) may clear an hr_admin step; an
 *  HR admin still cannot decide their own request (mirrors assertCanDecide's self-ban). */
async function assertIsHrAdmin(tx: Tx, ctx: SessionContext, subjectEmploymentId: string, label: string, standing: AdminStanding) {
  const isSuper = standing.superAdmin;
  if (!standing.admin) throw new Error(`Only HR can decide this ${label}`);
  if (!isSuper && ctx.personId != null) {
    const [subj] = await tx
      .select({ personId: employment.personId })
      .from(employment)
      .where(eq(employment.id, subjectEmploymentId))
      .limit(1);
    if (subj?.personId === ctx.personId) throw new Error(`You cannot decide your own ${label}`);
  }
}

/** 6fadb036 (gap-close) — dispatch a leave approval step to the right decider-authority check for its kind.
 *  Each kind's semantics are documented on LEVEL_KINDS (core/leave-approval-policy.ts). The self-approval
 *  ban applies to every kind (super_admin keeps the sole-admin escape hatch), matching assertCanDecide. */
/**
 * r293 phase 4 — THE ONE ENGINE CHANGE OF THE WHOLE ITEM: when does a step count as satisfied?
 *
 * A step is satisfied when the caller passes the gate for ANY ONE of its approvers. On a level with a
 * single approver — every level that existed before phase 4 — that is byte-for-byte the old behaviour,
 * because the loop runs once.
 *
 * ⚠️ WHAT THE LOOP MUST NOT DO, and the reason it is written this way. Each per-approver gate REFUSES BY
 * THROWING, so "try the next one" means catching. Catching indiscriminately would swallow a database
 * error and then quietly accept the request under a different approver, so the refusals are collected and
 * the FIRST one is re-thrown when every approver refuses — the caller sees a real reason, not a generic
 * one, and nothing is ever approved because an error was mistaken for a refusal.
 *
 * ⚠️ THE SELF-APPROVAL BAN SURVIVES INTACT, and that is the property most worth stating. Every gate
 * carries its own ban against the SUBJECT, so a requester who is one of the alternates is refused on that
 * alternate — and any OTHER alternate may still clear the step, which is exactly right: "Sarah or Ahmad"
 * with Sarah requesting means Ahmad approves, not that the level is skipped and not that Sarah approves
 * her own leave.
 */
/** Only explicit authority refusals are absence from a decision list; infrastructure/config faults propagate. */
function isLeaveDecisionRefusal(error:unknown):boolean {
  if(!(error instanceof Error)||error.constructor!==Error)return false;
  return [
    'You cannot decide your own leave request',
    'Only an admin or the administrative manager can decide this leave request',
    'Only HR can decide this leave request',
    ...HIGHER_SUPERIOR_REFUSALS,
    'Only Payroll or HR can decide this leave request',
    'Only the named approver or HR can decide this leave request',
    'No department head is set for this employee — an admin must decide or assign one',
    'No business unit head is set for this employee — an admin must decide or assign one',
    'Only the department head or HR can decide this leave request',
    'Only the business unit head or HR can decide this leave request',
  ].includes(error.message);
}

async function assertCanDecideLeaveStep(
  tx: Tx,
  ctx: SessionContext,
  subjectEmploymentId: string,
  kind: string,
  label: string,
  /** r293 phase 3 — the step's OWN named approver, for FIXED kinds. Read off the snapshot row, never
   *  re-resolved from the template: the snapshot is what makes a template edit safe for leave in flight,
   *  and a decider check that went back to the template would undo exactly that. */
  approverEmploymentId?: string | null,
  /** r293 phase 4 — the step's OWN alternates snapshot (the raw jsonb column). */
  approverAlternates?: unknown,
  /**
   * r301 (83511d3b) — WHICH DECISION this step belongs to, for the delegation scope. A leave request's steps
   * are 'leave.application' (the default, so every existing caller is unchanged); a cancellation's copied
   * steps are 'leave.cancellation', so a stand-in delegated for cancellations only clears cancellation
   * steps — the same scope a single-level cancellation has always been decided under.
   */
  taskType: LeaveDecisionTaskType = 'leave.application',
  /** The caller's standing for this employee, when a list has read it already for all its rows. */
  known?: AdminStanding,
) {
  // An HR role clears a level only for the employees it was given for. Elsewhere the caller decides as what they are
  // there: the superior, the stand-in or the approver the level names. One person's HR role for another company would
  // otherwise clear this company's HR level, and then the last one too.
  const standing = known ?? await adminStandingTx(tx, ctx, subjectEmploymentId);
  const alternates = sanitizeApprovalLevels(Array.isArray(approverAlternates) ? approverAlternates : []);
  const approvers: ApprovalApprover[] = [
    { kind: kind as ApprovalApprover['kind'], employmentId: approverEmploymentId ?? null },
    ...alternates.map((l) => ({ kind: l.kind, employmentId: l.employmentId })),
  ];
  const refusals: unknown[] = [];
  for (const approver of approvers) {
    try {
      await assertCanDecideAsApprover(tx, ctx, subjectEmploymentId, approver.kind, label, approver.employmentId, taskType, standing);
      return;
    } catch (e) {
      if(!isLeaveStepRefusal(e,label))throw e;
      refusals.push(e);
    }
  }
  throw refusals[0];
}

/** Whether a step's gate refused this caller, whichever record (`label`) it was asked about; any other error is a fault. */
function isLeaveStepRefusal(e: unknown, label: string): boolean {
  return isLeaveDecisionRefusal(e instanceof Error && e.constructor===Error ? new Error(e.message.replaceAll(label,'leave request')) : e);
}

/**
 * bf9cab9e — THE OPEN STEPS THIS CALLER'S DECISION CLOSES, in order: the first is the step it is recorded under. Refuses
 * with the gate's own words when none of the open steps is theirs to decide. Empty when no step is pending.
 *
 * One open step: that step, through the same gate as before and without another read. A level that asks everybody at once:
 * every open step is put to the gate, and of those the caller may decide, `stepsOfOneDecision` (lib/leave-open-steps.ts)
 * takes one person's. The decision, the reviewed decision of the assistant, the waiting lists and the native approver's
 * card all ask here, so what a person is shown is what their decision closes.
 */
async function chooseOpenLeaveStepsTx<S extends ChainStepRow>(tx: Tx, ctx: SessionContext, p: {
  of: 'application' | 'cancellation'; requestId: string; steps: readonly S[]; subjectEmploymentId: string; label: string;
  taskType: LeaveDecisionTaskType;
  /** The caller's standing for this employee, when a list has read it already for all its rows. */
  known?: AdminStanding;
}): Promise<S[]> {
  const open = openLeaveSteps(p.steps);
  const may = (step: S, known?: AdminStanding) => assertCanDecideLeaveStep(tx, ctx, p.subjectEmploymentId, step.approverKind, p.label,
    step.approverEmploymentId, step.approverAlternates, p.taskType, known);
  if (open.length < 2) {
    for (const step of open) await may(step, p.known);
    return open;
  }
  const standing = p.known ?? await adminStandingTx(tx, ctx, p.subjectEmploymentId);
  const allowed: S[] = [];
  let refused: unknown;
  for (const step of open) {
    try {
      await may(step, standing);
      allowed.push(step);
    } catch (e) {
      if (!isLeaveStepRefusal(e, p.label)) throw e;
      refused ??= e;
    }
  }
  if (!allowed.length) throw refused;
  const approvers = await tx.execute<OpenStepApprover>(sql`select a.step_index as "stepIndex",a.kind,coalesce(e.person_id,a.approver_employment_id) as who
    from (${leaveStepApproversSql({ of: p.of, requests: sql`lr.id=${p.requestId}::uuid`, roles: true })}) a left join employment e on e.id=a.approver_employment_id
    order by a.step_index,a.ord,a.approver_employment_id`);
  return stepsOfOneDecision({ allowed, approvers: [...approvers], me: ctx.personId ?? null, standIn: inStandInTurn(tx), administers: standing.admin });
}

/** Whether a pending request waits for the caller, for a list that only asks yes or no: through one of its open steps, or,
 *  when it has no steps, through assertCanDecide. A refusal is a no; any other error is a fault and is thrown. */
async function waitsForCallerTx(tx: Tx, ctx: SessionContext, open: readonly ChainStepRow[],
  p: { employmentId: string; label: string; taskType: LeaveDecisionTaskType; standing: AdminStanding }): Promise<boolean> {
  const { employmentId, label, taskType, standing } = p;
  for (const step of open.length ? open : [null]) {
    try {
      if (step) await assertCanDecideLeaveStep(tx, ctx, employmentId, step.approverKind, label, step.approverEmploymentId, step.approverAlternates, taskType, standing);
      else await assertCanDecide(tx, ctx, employmentId, label, scopeOf(taskType), standing);
      return true;
    } catch (e) {
      if (!isLeaveStepRefusal(e, label)) throw e;
    }
  }
  return false;
}

/**
 * bf9cab9e — the step this caller's decision would be recorded under, for a level that asks everybody at once: what the
 * phone sends back as the step its approver was shown. Null when none of the open steps is theirs to decide, when no step
 * is pending, and for a request they cannot see. A read: it changes nothing, and the decision works it out again.
 */
export function callerOpenLeaveStep(ctx: SessionContext, p: { of: 'application' | 'cancellation'; requestId: string }): Promise<number | null> {
  return withTenant(ctx, async (tx) => {
    const cancelling = p.of === 'cancellation';
    const [request] = cancelling
      ? await tx.select({ employmentId: leaveCancellationRequest.employmentId, status: leaveCancellationRequest.status }).from(leaveCancellationRequest).where(eq(leaveCancellationRequest.id, p.requestId))
      : await tx.select({ employmentId: leaveRequest.employmentId, status: leaveRequest.status }).from(leaveRequest).where(eq(leaveRequest.id, p.requestId));
    if (request?.status !== 'pending') return null;
    const steps: ChainStepRow[] = cancelling
      ? await tx.select().from(leaveCancellationStep).where(eq(leaveCancellationStep.cancellationRequestId, p.requestId))
      : await tx.select(chainStepColumns).from(leaveApprovalStep).where(eq(leaveApprovalStep.leaveRequestId, p.requestId));
    const label = cancelling ? 'leave cancellation' : 'leave request';
    try {
      const [own] = await chooseOpenLeaveStepsTx(tx, ctx, { ...p, steps, subjectEmploymentId: request.employmentId, label,
        taskType: cancelling ? 'leave.cancellation' : 'leave.application' });
      return own?.stepIndex ?? null;
    } catch (e) {
      if (isLeaveStepRefusal(e, label)) return null;
      throw e;
    }
  });
}

/** d2736b4c — who may decide a per-date request. Per-date rows exist only for one-level chains. A plain
 *  Direct Superior level writes no step and keeps the whole-request gate; any other one-level chain wrote its
 *  single step at submission, and that step's snapshot names who decides, exactly as on the step path. */
async function assertCanDecidePerDateTx(tx: Tx, ctx: SessionContext, req: { id: string; employmentId: string }) {
  const [step] = await tx.select().from(leaveApprovalStep)
    .where(and(eq(leaveApprovalStep.leaveRequestId, req.id), eq(leaveApprovalStep.status, 'pending')))
    .orderBy(asc(leaveApprovalStep.stepIndex)).limit(1).for('update');
  if (!step) return assertCanDecide(tx, ctx, req.employmentId, 'leave request', scopeOf('leave.application'));
  await assertCanDecideLeaveStep(tx, ctx, req.employmentId, step.approverKind, 'leave request', step.approverEmploymentId, step.approverAlternates);
}

/** The gate for ONE approver of a step — the per-kind decider authority. Unchanged by phase 4 except
 *  that it is now called once per approver instead of once per step. */
async function assertCanDecideAsApprover(
  tx: Tx,
  ctx: SessionContext,
  subjectEmploymentId: string,
  kind: string,
  label: string,
  approverEmploymentId: string | null | undefined,
  /** r301 — see assertCanDecideLeaveStep. */
  taskType: LeaveDecisionTaskType,
  standing: AdminStanding,
) {
  const isSuper = standing.superAdmin;
  // The employee's own HR admins hold full leave visibility + authority, so they can clear ANY step — this guarantees every
  // chain completes even when the designated role-holder/head lacks RLS visibility to the request. The designated
  // decider still clears their own step when they DO have access (checked below): a named person, a department or
  // business-unit head, or a superior in another company gets it for their turn (10420, ./leave-outside-approver).
  // A payroll partner who does not see the employee still does not: HR clears that step.
  const isAdminRole = standing.admin;
  // Shared self-approval ban (skipped for super_admin, like assertCanDecide / assertIsHrAdmin).
  const banSelf = async () => {
    if (isSuper || ctx.personId == null) return;
    const [subj] = await tx
      .select({ personId: employment.personId })
      .from(employment)
      .where(eq(employment.id, subjectEmploymentId))
      .limit(1);
    if (subj?.personId === ctx.personId) throw new Error(`You cannot decide your own ${label}`);
  };

  // bf9cab9e — the second to the fifth person above the employee, answered by the one walk (./leave-superiors). Only the
  // person at exactly this level clears it, or whoever stands in for them for the employee and everybody between: the
  // direct manager clearing a second-level step would be a silent single approval.
  if ((superiorDepthOf(kind) ?? 0) > 1) {
    await banSelf();
    if (isAdminRole) return; // HR/super clears any step (guaranteed visibility), as everywhere here.
    return assertHigherSuperiorTx(tx, ctx, subjectEmploymentId, kind, label, taskType);
  }

  switch (kind) {
    case 'direct_manager':
      // The direct-manager chain step is a leave APPLICATION decision — a scoped delegation must cover it.
      return assertCanDecide(tx, ctx, subjectEmploymentId, label, scopeOf(taskType), standing);
    // HR-tier / generic-admin gates. hr_manager and custom_role are cleared by HR/admins today; a distinct
    // ranked hr_manager role and a per-step bound custom role are documented follow-ups (ADR-0071 §i).
    case 'hr_admin':
    case 'hr_manager':
    case 'custom_role':
      return assertIsHrAdmin(tx, ctx, subjectEmploymentId, label, standing);
    case 'payroll': {
      await banSelf();
      if (isAdminRole) return; // HR/super clears it (guaranteed visibility)
      const [subj] = await tx
        .select({ companyId: employment.companyId })
        .from(employment)
        .where(eq(employment.id, subjectEmploymentId))
        .limit(1);
      const ok = (ctx.grants ?? []).some(
        (g) => g.role === 'payroll_partner' && (g.companyId == null || g.companyId === subj?.companyId),
      );
      if (!ok) throw new Error(`Only Payroll or HR can decide this ${label}`);
      return;
    }
    case 'specific_employee': {
      // r293 phase 3 — THE ONLY KIND THAT ROUTES TO A PERSON. No relationship is consulted: the step
      // carries the employment id it was generated with, and the person holding that employment decides.
      await banSelf();
      if (!approverEmploymentId) {
        // A fixed step with nobody named cannot exist (sanitizeApprovalLevels drops such a level, and
        // generation writes the pair together) — so reaching here means a hand-written row. Refuse
        // rather than fall through to an admin-only gate that would read as if the step were role-based.
        throw new Error(`This ${label} step names no approver — an admin must correct the template`);
      }
      if (ctx.personId != null) {
        const [named] = await tx
          .select({ personId: employment.personId })
          .from(employment)
          .where(eq(employment.id, approverEmploymentId))
          .limit(1);
        if (named?.personId === ctx.personId) return;
      }
      // HR/super clears it LAST, not first: unlike every other kind, this step has a specific human whose
      // decision is the point, so the named person is offered the step before the admin override applies.
      // The override still exists — it is what stops a fixed approver who has left stalling the chain
      // forever, which is the risk the builder warns about.
      if (isAdminRole) return;
      throw new Error(`Only the named approver or HR can decide this ${label}`);
    }
    case 'department_head':
    case 'business_unit_head': {
      await banSelf();
      if (isAdminRole) return; // HR/super clears it (guaranteed visibility)
      const head = await resolveSubjectHead(tx, subjectEmploymentId, kind);
      const roleLabel = kind === 'department_head' ? 'department head' : 'business unit head';
      if (head != null) {
        const [h] = await tx
          .select({ personId: employment.personId })
          .from(employment)
          .where(eq(employment.id, head))
          .limit(1);
        if (ctx.personId != null && h?.personId === ctx.personId) return;
      }
      // R51 (baf56348, migration 0286) — head-step HANDOVER: an active delegate OF THE RESOLVED HEAD may
      // clear the head's step. This is the piece that actually transfers head-level authority — the
      // admin-manager-anchored delegation branch (assertCanDecide) never reaches these branches, so before
      // this a HOD-to-HOD delegation handed over nothing at head steps. The head is re-resolved INSIDE the
      // definer boundary (app.subject_head): RLS hides the subject's assignment from a delegate, so the
      // RLS-scoped resolveSubjectHead above returns null under the delegate's session. The definer helper
      // re-validates window / live delegator / module scope / org scope at decision time; the self-ban
      // above still applies to the delegate.
      if (ctx.personId != null) {
        const res = await tx.execute(
          sql`SELECT app.can_decide_via_delegation_from(app.subject_head(${subjectEmploymentId}, ${kind}), ${subjectEmploymentId}, 'leave', ${taskType}) AS ok`,
        );
        if ((res as unknown as { ok: boolean }[])[0]?.ok) return;
      }
      if (head == null) throw new Error(`No ${roleLabel} is set for this employee — an admin must decide or assign one`);
      throw new Error(`Only the ${roleLabel} or HR can decide this ${label}`);
    }
    default:
      throw new Error(`Unknown approver step for this ${label}`);
  }
}

/** Resolve the subject's current department-head or business-unit-head employment id (null when unset).
 *  Uses the subject's CURRENT assignment (validTo/supersededAt null), the same predicate as elsewhere. */
export async function resolveSubjectHead(
  tx: Tx,
  subjectEmploymentId: string,
  kind: 'department_head' | 'business_unit_head',
): Promise<string | null> {
  if (kind === 'department_head') {
    const [row] = await tx
      .select({ head: department.headEmploymentId })
      .from(assignment)
      .innerJoin(department, eq(department.id, assignment.departmentId))
      .where(
        and(
          eq(assignment.employmentId, subjectEmploymentId),
          isNull(assignment.validTo),
          isNull(assignment.supersededAt),
        ),
      )
      .limit(1);
    return row?.head ?? null;
  }
  const [row] = await tx
    .select({ head: businessUnit.headEmploymentId })
    .from(assignment)
    .innerJoin(department, eq(department.id, assignment.departmentId))
    .innerJoin(businessUnit, eq(businessUnit.id, department.businessUnitId))
    .where(
      and(
        eq(assignment.employmentId, subjectEmploymentId),
        isNull(assignment.validTo),
        isNull(assignment.supersededAt),
      ),
    )
    .limit(1);
  return row?.head ?? null;
}

// endDate is widened in (alongside days/startDate) for the on-approval payroll-impact enrichment below. At
// runtime decideLeave passes the full leave_request row, so endDate is always present; the type just exposes it.
// unpaidDays (a7fab30b) is widened in for the same reason: at runtime every caller passes the full
// leave_request row, so it is always present; the type just exposes it. d5444f97: required, because null and 0 are
// different records (lib/leave-recorded-days.ts) and a row read without the column would be neither.
type DecidableLeave = { id: string; employmentId: string; leaveTypeId: string; days: string; startDate: string; endDate: string; unpaidDays: string | null; eventDate?: string | null };

/** Final approval: balance gate + ledger debit + status flip + event. daysOverride (ADR-0068 §4E) lets the
 *  per-date finalization debit only the sum of APPROVED dates instead of the whole request span; it defaults
 *  to req.days for every non-per-date caller (byte-identical behaviour). Guard: since §4C excludes REPLACEMENT
 *  from per-date approval, the daysOverride path never reaches the consumeReplacementLeaveTx branch with a
 *  partial `need`; we assert that invariant so the TOIL consume-on-approve register is never under-consumed.
 *  `mixed` (Partial Leave Approval notification fix): the sole caller that sets it is decideLeaveDate's
 *  finalization when ≥1 date was approved AND ≥1 was rejected — it tags the approved-event payload so the
 *  notification renderer emits the honest "partially approved — see the breakdown" body instead of a flat
 *  "approved". It defaults to false/omitted so every non-per-date call site's event payload is byte-identical
 *  to today (the multi-step chain finalization and the single-step whole-request approval never pass it). */
/** The per-date outcome carried into a MIXED approval event so the notification renderer can list which
 *  dates were approved / rejected (and why) instead of a generic "see the breakdown". Only populated for the
 *  mixed case; omitted for every whole-request / all-approved caller so their payload stays byte-identical. */
type PerDateOutcome = { approved: string[]; rejected: { date: string; reason: string | null }[] };

async function finalizeLeaveApproval(
  tx: Tx,
  ctx: SessionContext,
  req: DecidableLeave,
  deciderEmploymentId?: string,
  daysOverride?: number,
  mixed = false,
  perDateOutcome?: PerDateOutcome,
  payrollChangedDates?: readonly string[],
  returnEventId = false,
  /** 60c7dca0 — how the final decision was taken; absent on the per-date path (unlabelled). */
  acting?: LeaveActing,
) {
  // What the balance gate and the debit below need of the leave type, read once: its role and code, and (cdf9ca48) its
  // balance source. Both approval paths (multi-step final clearance and single-step) funnel through this function.
  const [lt] = await tx
    .select({
      code: leaveType.code,
      // 3fb1a611 (r299) — `role` WAS MISSING, so `leaveTypeIs(lt, 'replacement')` below fell back to the code
      // alone: a tenant whose replacement type is classified by role and coded anything but REPLACEMENT
      // (production's is `RL`, 5ff7daff) approved Replacement Leave WITHOUT consuming a single credit from the
      // register, leaving every credit 'active' for the expiry sweep to convert or lapse a second time.
      role: leaveType.role,
      paid: leaveType.paid,
      balanceSourceTypeId: leaveType.balanceSourceTypeId,
      // dea9ee30 — Daily Accrual on a schedule: days may be waiting to be added.
      dailySchedule: dailyLeaveScheduleSql,
      // ea12f4c1 — No Balance: nothing is measured or taken below.
      entitlementType: leaveType.entitlementType,
      // 9861b8a4 — the approval gate below now consults these. See its comment for why the pair, and not
      // the switch alone, is what unlocks it.
      allowNegativeBalance: leaveType.allowNegativeBalance,
      maxNegativeBalance: leaveType.maxNegativeBalance,
      // 2e1666ba Part 3 — the Event / Lifetime Quota, re-checked and credited below.
      name: leaveType.name,
      yearCycleOverride: leaveType.yearCycleOverride,
      eventDaysPerEvent: leaveType.eventDaysPerEvent,
      eventMaxEvents: leaveType.eventMaxEvents,
      eventMaxTotalDays: leaveType.eventMaxTotalDays,
    })
    .from(leaveType)
    .where(eq(leaveType.id, req.leaveTypeId))
    .limit(1);
  // Balance Deduction Source (cdf9ca48): the ledger this approval actually moves. Resolved from the SAME
  // column availableLeaveBalance read at submission, so the gate below and the guard the employee already
  // passed are talking about one balance. NULL ⇒ the request's own type (every type until one is switched).
  // ea12f4c1 — a No Balance type asks nobody's balance, a stored source included: its 0-day row goes to its own ledger.
  // d5444f97 (owner decision D1) — so does an application that was sent as paid without a balance, when its leave type keeps one
  // by now: the employee was told that it is paid, and that it asks for no days.
  const noBalance = leaveTypeHasNoBalance(lt) || leaveRecordedPaidWithoutBalance(req.unpaidDays);
  const balanceTypeId = (noBalance ? null : lt?.balanceSourceTypeId) ?? req.leaveTypeId;
  // Security (assessment 2026-09, finding M3). Serialise every balance-affecting approval for one
  // (employee, balance ledger) so two concurrent approvals cannot each read the same pre-debit balance,
  // both pass the check below, and jointly overshoot the (allow-negative) floor. Same transaction-scoped
  // advisory-lock pattern the claims reserve/settle path uses (core/claims.ts lockClaimLimit); released at
  // COMMIT. Whole-request double-processing is separately prevented by the FOR UPDATE row lock the decide
  // entry points take on the leave_request row.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`leave-balance:${ctx.tenantId}:${req.employmentId}:${balanceTypeId}`}, 0))`);
  let balance = noBalance ? 0 : await leaveBalance(tx, req.employmentId, balanceTypeId);
  // Allow Unpaid Leave (a7fab30b): only the covered part is a balance movement. The unpaid excess was
  // measured against the balance at submission and is settled through payroll, so debiting it here would
  // charge the employee twice — once in days, once in pay. NULL/absent ⇒ the full span, as before.
  const unpaid = Number(req.unpaidDays ?? 0);
  // approvedDays = the days actually being approved (the whole span, or the per-date subset). `need` is the
  // subset of THOSE that draws on the balance. They differ only for a part-unpaid request; keeping them
  // separate matters because the combined-pool limit and the payroll advisory below count leave TAKEN, which
  // includes the unpaid days, while the ledger counts only what was paid for out of the balance.
  const approvedDays = daysOverride ?? Number(req.days);
  const need = noBalance ? 0 : round2(Math.max(0, approvedDays - unpaid));
  // d5444f97 (owner decision D1) — without a balance the days are all unpaid or all paid, as the application recorded when it was
  // sent: changing Allow Unpaid Leave since then changes nothing for it. One that recorded neither (sent before HR chose No
  // Balance, or Emergency Leave's unpaid part, which records no split) follows the leave type as it is now.
  const sentAsUnpaid = unpaid > 0 && unpaid >= Number(req.days);
  const unpaidWithoutBalance = leaveRecordedPaidWithoutBalance(req.unpaidDays) || !(sentAsUnpaid || leaveTypeEveryDayUnpaid(lt)) ? 0 : approvedDays;
  // 9861b8a4 — THE APPROVAL GATE FINALLY CONSULTS allow_negative_balance, and it is OPT-IN PER TYPE.
  //
  // Until now this refused ANY below-zero result without ever reading the flag, so a type set to "Yes"
  // let an employee SUBMIT leave they had not earned and then refused it at approval. A balance could not
  // fall below zero through the ordinary apply-and-approve route at all; every negative balance in the
  // system arrived via an adjustment or an expiry sweep. bc512dc3's floor was therefore capping how far a
  // SUBMITTED application could reach, not how far an approved balance could fall.
  //
  // ⚠️ THE SWITCH ALONE IS NOT ENOUGH, DELIBERATELY. Loosening on `allowNegativeBalance` by itself would
  // have changed behaviour immediately for every type that already carries it — on production that is a
  // set nobody chose with this consequence in mind, because the flag has never meant what it said here.
  // The unlock is the PAIR: the switch on AND a floor typed in. A type set to Yes with no floor keeps
  // today's behaviour exactly, so this ships inert and turns on one leave type at a time, as its
  // administrator decides. The leave-type screen lists the Yes-without-a-figure types so that decision is
  // visible rather than buried.
  //
  // The floor is enforced against the SAME balance this gate reads (the resolved balance source), so the
  // submit-time check and this one can never be talking about different ledgers.
  // 2e1666ba Part 3 — EVENT / LIFETIME QUOTA. Re-checked here for the reason every limit below is (a second
  // application for the same event, approved first, or a quota HR lowered since submission), with THIS request
  // excluded so the pending row it is counts once. The type has no ledger grant, so the approval credits exactly
  // the days it is about to debit (EVENT_QUOTA_REASON, keyed to the event date so a cancellation of any request for
  // that event, a part-cancelled segment included, releases that event's credit and no other): the ledger records the leave as taken and never shows the type below zero. A request
  // filed before its type moved to the event cycle names no event and is decided on its ledger as before.
  const eventConfig = noBalance ? null : eventQuotaConfig(lt);
  const eventDate = eventConfig
    ? (req.eventDate !== undefined ? req.eventDate
      : (await tx.select({ eventDate: leaveRequest.eventDate }).from(leaveRequest).where(eq(leaveRequest.id, req.id)).limit(1))[0]?.eventDate ?? null)
    : null;
  let eventCredit = 0;
  if (eventConfig && eventDate != null && balanceTypeId === req.leaveTypeId) {
    const quota = await readEventQuotaTx(tx, { employmentId: req.employmentId, leaveTypeId: req.leaveTypeId, eventDate, excludeRequestId: req.id }, eventConfig);
    assertEventQuotaCovers(lt?.name ?? 'This leave', quota, need);
    if (need > 0) {
      await tx.insert(leaveLedger).values({
        tenantId: ctx.tenantId,
        employmentId: req.employmentId,
        leaveTypeId: req.leaveTypeId,
        entryType: 'adjustment',
        days: need.toFixed(2),
        reason: eventQuotaReason(eventDate),
        effectiveOn: req.startDate,
      });
      eventCredit = need;
    }
  }
  // dea9ee30 — the days were there when the employee applied, or were added then. A correction since may have taken some; what was earned
  // meanwhile counts before the approval is refused.
  let earned = NO_DAYS_WAITING;
  if (round2(balance + eventCredit - need) < 0) {
    earned = await daysNotAddedTx(tx, ctx, { schedule: lt?.dailySchedule, employmentId: req.employmentId, today: todayInKualaLumpur(), write: true });
    balance = round2(balance + earned.days);
  }
  const negativeFloor = lt?.allowNegativeBalance === true ? Number(lt.maxNegativeBalance ?? Number.NaN) : Number.NaN;
  const negativeAllowed = Number.isFinite(negativeFloor) && negativeFloor > 0;
  if (noBalance) {
    // Nothing is taken from a balance, so there is no balance to fall below zero.
  } else if (negativeAllowed) {
    if (round2(balance + eventCredit - need) < -negativeFloor) {
      throw new NegativeLeaveBalanceLimitExceededError({
        leaveTypeName: lt?.code ?? 'leave',
        maxNegativeBalance: negativeFloor,
        availableDays: round2(balance),
        requestedDays: need,
      });
    }
  } else if (balance + eventCredit - need < 0) {
    throw new InsufficientLeaveBalanceError();
  }
  // Combined Leave Type Limit (R44 4c48fd1f, Stage 2): re-check the shared pool at approval time (a second
  // approver / stale pending set could otherwise breach it). Exclude THIS request from the usage sum and add
  // its days back, so the pending row it represents is counted exactly once. Counts the days TAKEN
  // (approvedDays), unpaid ones included — a combined-limit pool caps absence, not balance spend.
  //
  // Per-application LENGTH — the leave type's Maximum Consecutive Leave (c6ffa725 rev 2) composed with the
  // group's per-application cap (r82a 1ef1cf95) — re-checked at approval for the same reason: a cap set or
  // tightened between submission and approval must not be approvable through.
  //
  // MEASURED ON THE APPLICATION, not the per-date subset, in BOTH units: the span is startDate..endDate and
  // the charged days are the request's own `days`, NOT `approvedDays`. Partial approval narrows which dates
  // are granted; it does not turn a 5-day application into a 3-day one, and approving 3 of 5 days must not
  // slip a 5-day application past a 3-day cap.
  const chargedDays = Number(req.days);
  const sharedGroup = chargedDays > 0 || approvedDays > 0
    ? await readSharedLeaveGroupLimit(tx, req.leaveTypeId) : undefined;
  await enforceApplicationLengthLimit(tx, sharedGroup, {
    leaveTypeId: req.leaveTypeId,
    startDate: req.startDate,
    endDate: req.endDate,
    chargedDays,
  });
  await enforceSharedLeaveGroupLimit(tx, sharedGroup, {
    employmentId: req.employmentId,
    startDate: req.startDate,
    requestedDays: approvedDays,
    excludeRequestId: req.id,
  });
  // Application Limits (c6ffa725): re-check the TYPE's annual application ceiling at approval, for the same
  // reason the pool limit is re-checked — a limit set or tightened after submission, or a second approver
  // clearing a stale pending set, must not be approvable through. THIS request is excluded from the usage
  // sum and its days added back, so the pending row it represents is counted exactly once. Counts the days
  // TAKEN (approvedDays), unpaid ones included: this caps absence, not balance spend.
  await enforceLeaveYearApplicationLimit(tx, {
    employmentId: req.employmentId,
    leaveTypeId: req.leaveTypeId,
    startDate: req.startDate,
    requestedDays: approvedDays,
    excludeRequestId: req.id,
  });
  await tx.insert(leaveLedger).values({
    tenantId: ctx.tenantId,
    employmentId: req.employmentId,
    // Balance Deduction Source (cdf9ca48): the SOURCE type's ledger — the borrowing type keeps none of its
    // own. The leave_request row is untouched, so leave history still reads as the type applied for.
    leaveTypeId: balanceTypeId,
    entryType: 'debit',
    days: (-need).toFixed(2),
    sourceRequestId: req.id,
    effectiveOn: req.startDate,
  });
  await tx
    .update(leaveRequest)
    .set({ status: 'approved', decidedByEmploymentId: deciderEmploymentId ?? null, decidedAt: sql`now()`, ...actingColumnsOfRequest(acting),
      // ea12f4c1 — the record of an approved leave without a balance says of every approved day whether it is unpaid.
      ...(noBalance ? { unpaidDays: unpaidWithoutBalance.toFixed(2) } : {}) })
    .where(eq(leaveRequest.id, req.id));
  await markPayrollAfterLeaveApprovalTx(tx, req.id, 'approval', { changedDates:payrollChangedDates });
  // Marriage Leave (72fca31d rule 3) — the approval that grants the leave also records the fact it is
  // granted FOR: Single becomes Married. Here, after the status flip, because migration 0485's writer
  // refuses on a request that is not approved — the row has to be true before the fact follows from it.
  // Same transaction: the leave and the marital status commit together or neither does.
  await applyMarriageLeaveMaritalStatusTx(tx, ctx, {
    lt,
    requestId: req.id,
    employmentId: req.employmentId,
    deciderEmploymentId: deciderEmploymentId ?? null,
  });
  // RL Control Engine (0113): when the consumed type is REPLACEMENT, decrement the toil_accrual register
  // FIFO-by-expiry so the active/expired split stays authoritative and the year-end close never double-debits
  // already-spent credits. The ledger debit above is the balance authority; this only updates the register.
  // NOT gated by TOIL_ENABLED (bug #21): if a register row exists it MUST be consumed on approval, else a
  // later expiry/close re-debits the full credit (negative balance + spurious convert-to-pay). The flag
  // gates accrual/UI, not this consume-on-approve invariant — consumeReplacementLeaveTx is a safe no-op
  // when there is no active accrual to decrement.
  // r300 (3fb1a611) — ONLY WHERE THE REGISTER IS IN USE. Reading the role (above) made production's RL type
  // reach this branch for the first time; for an employee who never held a credit there is nothing to consume and
  // no reason to refuse a per-date approval that main let through, so the branch is exactly main's no-op for them.
  if (leaveTypeIs(lt, 'replacement') && (await employmentHoldsCreditsTx(tx, ctx.tenantId, req.employmentId))) {
    // ADR-0068 §4E guard: a partial (per-date) debit must never reach REPLACEMENT — §4C excludes REPLACEMENT
    // from per-date approval, so daysOverride is always undefined here. Assert it so a future regression that
    // wires per-date approval to a REPLACEMENT type fails loudly instead of under-consuming the TOIL register.
    if (daysOverride !== undefined) {
      throw new Error('per-date (partial) approval is not supported for REPLACEMENT leave');
    }
    await consumeReplacementLeaveTx(tx, ctx, {
      employmentId: req.employmentId,
      requestId: req.id,
      need,
      effectiveOn: req.startDate,
    });
  }
  await earned.record();
  return appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-request',
    aggregateId: req.id,
    eventType: 'leave-request.approved',
    actor: actorOf(ctx),
    subjectEmploymentId: req.employmentId,
    payload: {
      decision: 'approved',
      deciderEmploymentId: deciderEmploymentId ?? null,
      // 60c7dca0 — how it was decided (assigned / delegate / administrator / on_behalf) and for whom. Absent when the
      // caller passes no acting record (the per-date path), so that payload is unchanged.
      ...leaveActingPayload(acting),
      ...outsideTurnPayload(tx, () => req),
      // Partial Leave Approval notification fix (ADR-0068 follow-up): only the mixed per-date outcome
      // (≥1 approved + ≥1 rejected) sets this. It is the single minimal signal the notification renderer
      // reads to emit the "partially approved" body. Omitted (not `mixed: false`) for every other caller so
      // the whole-request / all-approved payload shape stays byte-identical to today.
      ...(mixed ? { mixed: true } : {}),
      // Partial Leave Approval (R17 600be8ac): when mixed, carry the per-date breakdown into the payload so
      // the notification renderer emits a self-contained body listing the approved + rejected dates and the
      // rejection reason — the reporter's ask #5. Only spread when present ⇒ byte-identical for every other caller.
      ...(mixed && perDateOutcome ? { perDateOutcome } : {}),
    },
  }, { returnId: returnEventId });
}

/** Terminal rejection: status flip + event (no ledger write). */
async function finalizeLeaveRejection(
  tx: Tx,
  ctx: SessionContext,
  req: DecidableLeave,
  deciderEmploymentId?: string,
  extra?: Record<string, unknown>,
  returnEventId = false,
  /** 60c7dca0 — see finalizeLeaveApproval. */
  acting?: LeaveActing,
) {
  await tx
    .update(leaveRequest)
    .set({ status: 'rejected', decidedByEmploymentId: deciderEmploymentId ?? null, decidedAt: sql`now()`, ...actingColumnsOfRequest(acting) })
    .where(eq(leaveRequest.id, req.id));
  return appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-request',
    aggregateId: req.id,
    eventType: 'leave-request.rejected',
    actor: actorOf(ctx),
    subjectEmploymentId: req.employmentId,
    payload: { decision: 'rejected', deciderEmploymentId: deciderEmploymentId ?? null, ...(extra ?? {}), ...leaveActingPayload(acting), ...outsideTurnPayload(tx, () => req) },
  }, { returnId: returnEventId });
}

/**
 * r301 (board 83511d3b) — THE STEP-ADVANCE RULE, extracted out of decideLeave so a cancellation of approved
 * leave walks the ORIGINAL request's levels by the same rule, not by a copy of it.
 *
 * Given a chain's step rows (ordered by step_index), it decides the CALLER'S OPEN step — the lowest-index pending
 * one, or, in a level that asks everybody at once (bf9cab9e), theirs — and says what happens next:
 *   · it is chosen and authorised through chooseOpenLeaveStepsTx and assertCanDecideLeaveStep (the per-kind decider
 *     gate, the any-one alternates, the self-approval ban on every kind, HR admins able to clear any step so a departed
 *     approver never strands a chain) — under the caller's delegation `taskType`;
 *   · the decision is written onto that step (by the caller's writer: the two chains live in two tables), and onto
 *     every other open step that asks the same person, who decides once;
 *   · a rejection at ANY level is terminal, whatever the others in the level have said; an approval leaves the request
 *     pending while any step is, and only the LAST one is final.
 * The caller holds the request row FOR UPDATE and read the steps after that, so two decisions at the same moment come
 * here one after the other and the second sees what the first closed.
 * Returns null when there is no chain to walk (no rows, or none pending) — the caller's single-step path,
 * exactly as before. It writes nothing but the steps: finalising the request is the caller's business.
 */
type ChainStepRow = {
  id: string;
  stepIndex: number;
  approverKind: string;
  approverEmploymentId: string | null;
  approverAlternates: unknown;
  status: string;
  /** bf9cab9e — the level the step belongs to, and whether it asks everybody at once; null before migration 10920. */
  levelIndex: number | null;
  openTogether: boolean | null;
};
/** What deciding a step reads of its row, for a request's steps. */
const chainStepColumns = {
  id: leaveApprovalStep.id, stepIndex: leaveApprovalStep.stepIndex, status: leaveApprovalStep.status, approverKind: leaveApprovalStep.approverKind,
  approverEmploymentId: leaveApprovalStep.approverEmploymentId, approverAlternates: leaveApprovalStep.approverAlternates,
  levelIndex: leaveApprovalStep.levelIndex, openTogether: leaveApprovalStep.openTogether,
};
/** `current` is the step the decision is recorded under; `closed` has it first, then the same person's other open steps. */
type ChainStepOutcome<S extends ChainStepRow> = { current: S; closed: S[] } & (
  | { outcome: 'rejected' | 'final' }
  | { outcome: 'advanced'; next: S });
/** The steps a decision closed, for its event: named only when there was more than the one the event already names. */
const closedStepsPayload = (closed: readonly ChainStepRow[]) => (closed.length > 1 ? { steps: closed.map((step) => step.stepIndex) } : {});

async function decideCurrentChainStep<S extends ChainStepRow>(
  tx: Tx,
  ctx: SessionContext,
  p: {
    of: 'application' | 'cancellation';
    requestId: string;
    steps: readonly S[];
    subjectEmploymentId: string;
    label: string;
    taskType: LeaveDecisionTaskType;
    decision: 'approved' | 'rejected';
    writeStepDecision: (steps: readonly S[]) => Promise<void>;
    /** The step the caller saw, where they said so (assertExpectedLeaveStep). */
    expectedStepIndex?: number | null;
    /** 60c7dca0 — Approve on Behalf only: the open steps of the approver it is decided for. The caller's authority was
     *  already proved for them (the leave.approve_on_behalf key for the company and the named approver of an open step),
     *  so the per-kind gate, which asks whether the CALLER is an approver, is not asked again. Every other caller leaves
     *  it unset. */
    stepsOnBehalf?: readonly (number | null)[];
  },
): Promise<ChainStepOutcome<S> | null> {
  // 6fadb036 (gap-close): dispatch to the right decider-authority for the step's kind. r293 added
  // manager_manager (a second hop up the reporting line; since bf9cab9e also the third to the fifth) and specific_employee (the one FIXED kind);
  // each kind's resolver lives in assertCanDecideLeaveStep, and the step's OWN `approverEmploymentId`
  // — the snapshot, not the template — is what a fixed step routes on.
  const closed = p.stepsOnBehalf
    ? openLeaveSteps(p.steps).filter((step) => p.stepsOnBehalf!.includes(step.stepIndex))
    : await chooseOpenLeaveStepsTx(tx, ctx, p);
  const [current] = closed;
  if (!current) {
    // Only a request without a pending step is decided as a whole by the caller: never one that still asks somebody.
    if (openLeaveSteps(p.steps).length) throw new LeaveStaleStepError();
    return null;
  }
  // Somebody asked twice in different roles answers for one step at a time: never for another than the one they saw.
  if (p.expectedStepIndex != null && !closed.some((step) => step.stepIndex === p.expectedStepIndex)) throw new LeaveStaleStepError();
  await p.writeStepDecision(closed);
  if (p.decision === 'rejected') return { outcome: 'rejected', current, closed };
  const [next] = openLeaveSteps(p.steps.filter((step) => !closed.includes(step)));
  return next ? { outcome: 'advanced', current, closed, next } : { outcome: 'final', current, closed };
}

/**
 * D5(b), 2026-10-28 — the approval step a caller decided against has moved. Raised only when the caller passed
 * an expected step (the native approver, T3); the web passes none and keeps its existing refusals.
 */
export class LeaveStaleStepError extends Error {
  readonly code = 'stale_step' as const;
  constructor() {
    super('This request has moved on since you opened it. Reload it before deciding.');
    this.name = 'LeaveStaleStepError';
  }
}
/**
 * 8c6b510b — the application has a row for each requested date, so each date is decided (decideLeaveDates) and the
 * application only follows from them. The calendar, attendance and payroll read those rows: deciding the application as a
 * whole would settle it and leave its dates waiting, an approved leave that nobody sees.
 */
export class LeaveDecidedByDateError extends Error {
  readonly code = 'decided_by_date' as const;
  constructor() {
    super('This leave is decided date by date. Open Approvals and review its dates.');
    this.name = 'LeaveDecidedByDateError';
  }
}
/**
 * The expected-step check. `expected` undefined ⇒ not checked. Otherwise it is the `stepIndex` of the open step the
 * caller saw, or null for "no pending step row" (a single-level chain). A request that is no longer pending, or
 * where that step is no longer open, is stale. In a level that asks everybody at once (bf9cab9e) somebody else's
 * decision does not make the caller's own step stale.
 */
function assertExpectedLeaveStep(
  status: string,
  steps: readonly LeaveStepState[],
  expected: number | null | undefined,
): void {
  if (expected === undefined) return;
  const open = openLeaveSteps(steps);
  if (status !== 'pending' || (expected === null ? open.length > 0 : !open.some((step) => step.stepIndex === expected))) throw new LeaveStaleStepError();
}
/**
 * A leave cohort writer (year-open, earned accrual, carry expiry) run for ONE BATCH of employees by a background
 * job or a chunked timer (core/leave-cohort-run.ts), so no transaction holds the tenant's Access and leave locks for
 * the whole cohort. Inside the caller's transaction, and handing over the summary event it would have appended:
 * the caller appends one event for the whole run. Nothing about the calculation changes; each employee's result
 * depends only on that employee, so a batch computes exactly what the whole-cohort run computes for it.
 */
export type LeaveCohortStepRun = {
  tx: Tx;
  onSummary: (payload: Record<string, unknown>) => void;
  /** Carry expiry only (it has no employee scope of its own): restrict the sweep to these employments. */
  employmentIds?: readonly string[];
  /** Earned accrual only: the run's own reads, made once for the whole run instead of once per batch
   * (`readEarnedAccrualRunInputsTx`). Used only for the same as-at date and leave-type scope; the caller
   * guarantees they are still current (core/leave-cohort-worker.ts re-checks them before every batch). */
  preload?: EarnedAccrualRunInputs;
};
/** What earned accrual reads once per run rather than per employee: the scoped active leave types, the types with
 * a table in force at the as-at date, the template resolver for every employee the run may reach, and whether the
 * run's whole-scope protected-period check has already passed (the synchronous run made it once, at its start). */
export type EarnedAccrualRunInputs = {
  asOf: string;
  leaveTypeIds: string[];
  activeTypes: Awaited<ReturnType<typeof readEarnedAccrualActiveTypesTx>>;
  templateConfigured: Set<string>;
  resolver: Awaited<ReturnType<typeof buildTemplateEntitlementResolver>>;
  periodChecked: boolean;
};
/** Which of the covered types (`creditRunCovers`) the sweep accrues: with a table in force, configured, earned method. */
function earnedAccrualTypeIdsOf(types: readonly { id: string; code: string | null; role: string | null; accrualMethod: string | null; accrualUnconfigured?: Date | string | null }[], templateConfigured: ReadonlySet<string>) {
  return types
    .filter((t) => {
      if (!templateConfigured.has(t.id)) return false;
      // bc36c768 — THE NOT-CONFIGURED GATE, ahead of method resolution. An unconfigured type is not an
      // earned type and is not a lump type; it is a type that grants nothing until HR configures it.
      if (isAccrualUnconfigured(t)) return false;
      return isEarnedMethod(t.accrualMethod);
    })
    .map((t) => t.id);
}
/** The earned accrual run's once-per-run reads (see `EarnedAccrualRunInputs`), for every employee it may reach. */
export async function readEarnedAccrualRunInputsTx(tx: Tx, p: { asOf: string; leaveTypeIds?: string[]; employmentIds: readonly string[]; periodChecked: boolean }): Promise<EarnedAccrualRunInputs> {
  const leaveTypeIds = (p.leaveTypeIds ?? []).filter(Boolean);
  const activeTypes = await readEarnedAccrualActiveTypesTx(tx, leaveTypeIds);
  const templateConfigured = await leaveTypeIdsWithTemplatesAt(tx, p.asOf);
  const earnedTypeIds = earnedAccrualTypeIdsOf(activeTypes.filter((t) => creditRunCovers(t)), templateConfigured);
  const resolver = await buildTemplateEntitlementResolver(tx, { employmentIds: [...p.employmentIds], leaveTypeIds: earnedTypeIds, asOf: p.asOf });
  return { asOf: p.asOf, leaveTypeIds, activeTypes, templateConfigured, resolver, periodChecked: p.periodChecked };
}
/** D5(a) — run in the caller's transaction when one is passed (a mobile command receipt), else in a new one. */
function withLeaveTx<T>(ctx: SessionContext, existingTx: Tx | undefined, run: (tx: Tx) => Promise<T>, readOnlySnapshot = false): Promise<T> {
  return existingTx ? run(existingTx) : withTenant(ctx, run, readOnlySnapshot ? { readOnlySnapshot: true } : undefined);
}

/** The refusal `assertInformationLeavePeriodTx` throws. The sentence is unchanged; the type lets a screen or a tool
 * recognise it as a domain refusal rather than an unexpected failure. */
export const INFORMATION_LEAVE_REVIEW_MESSAGE='Historical leave processing before an information-only correction requires review. Use a current processing date or exclude the corrected employee.';
export class LeaveInformationCorrectionReviewError extends Error {
 constructor(){super(INFORMATION_LEAVE_REVIEW_MESSAGE);this.name='LeaveInformationCorrectionReviewError';}
}
type InformationLeaveScope={employmentIds?:readonly string[];companyIds?:readonly string[];gradeIds?:readonly string[]};
/** The events that make the boundary below, over `domain_event ev`. */
const informationLeaveEventCond=(asOf:string)=>sql`((ev.event_type='employment.information.corrected' and ev.payload->>'effectiveOn'>${asOf} and (coalesce(jsonb_typeof(ev.payload->'fields'),'none')<>'array' or exists(select 1 from jsonb_array_elements_text(ev.payload->'fields') field where field in (${sql.join(INFORMATION_LEAVE_FIELDS.map(field=>sql`${field}`),sql`,`)})))) or (ev.event_type='employment.movement.reversed' and ev.payload->>'closedPayrollCorrectedOn'>${asOf}))`;
/** The one predicate for "this employment has an information-only correction (or a closed-payroll Movement
 * reversal) dated after `asOf` that leave processing reads". Shared by the guard and the preview's reader. */
function informationLeavePeriodWhere(asOf:string,scope:InformationLeaveScope){
 return and(
  scope.employmentIds!==undefined?(scope.employmentIds.length?inArray(employment.id,[...scope.employmentIds]):sql`false`):undefined,
  scope.companyIds?.length?inArray(employment.companyId,[...scope.companyIds]):undefined,
  scope.gradeIds?.length?inArray(employment.gradeId,[...scope.gradeIds]):undefined,
  // 646355e5 — an acknowledged Movement correction behind closed payroll is the same kind of boundary.
  // ccd3a65c (ADR-0163 amendment) — only corrections of a field leave processing reads. A notice-period,
  // probation-length or Direct Superior correction does not change any leave answer; an event without a
  // field list (none is written) is treated as relevant.
  sql`exists(select 1 from domain_event ev where ev.tenant_id=app.current_tenant_id() and ev.subject_employment_id=${employment.id} and ${informationLeaveEventCond(asOf)})`,
 );
}

/** Information-only corrections apply to future processing. Earlier leave runs require an
 * independent historical review rather than interpreting today's corrected service/grade/company.
 * This guard runs after the ordinary dependency locks and before any ledger writes. */
export async function assertInformationLeavePeriodTx(tx:Tx,asOf:string,scope:InformationLeaveScope={}){
 const [protectedPeriod]=await tx.select({id:employment.id}).from(employment).where(informationLeavePeriodWhere(asOf,scope)).limit(1);
 if(protectedPeriod)throw new LeaveInformationCorrectionReviewError();
}

/** Read-only: WHICH of the given employments the guard above would refuse at `asOf`, in one statement. For a
 * preview that names them and leaves them out instead of failing the whole selection. It never relaxes the
 * guard: the run still calls `assertInformationLeavePeriodTx` over its own scope. */
export async function informationLeaveReviewEmploymentIdsTx(tx:Tx,asOf:string,employmentIds:readonly string[]):Promise<string[]>{
 if(!employmentIds.length)return [];
 const rows=await tx.select({id:employment.id}).from(employment).where(informationLeavePeriodWhere(asOf,{employmentIds})).orderBy(employment.id);
 return rows.map(row=>row.id);
}

/** fed8129b — what was corrected, for the employees a list is about to name: the latest correction the guard above stops at, its
 * date, and the fields leave processing reads. No field: a Movement correction behind closed payroll, or an event without a list.
 * `recordedBy` answers as of an earlier run. */
export type InformationLeaveCorrection={employmentId:string;on:string;fields:(typeof INFORMATION_LEAVE_FIELDS)[number][]};
export async function informationLeaveCorrectionsTx(tx:Tx,asOf:string,employmentIds:readonly string[],recordedBy?:string):Promise<InformationLeaveCorrection[]>{
 if(!employmentIds.length)return [];
 const rows=await tx.execute<{id:string;corrected_on:string;fields:unknown}>(sql`select distinct on (ev.subject_employment_id) ev.subject_employment_id as id,
   case when ev.event_type='employment.information.corrected' then ev.payload->>'effectiveOn' else ev.payload->>'closedPayrollCorrectedOn' end as corrected_on, ev.payload->'fields' as fields
  from domain_event ev where ev.tenant_id=app.current_tenant_id() and ev.subject_employment_id=any(${uuidArrayParam([...employmentIds])}) and ${informationLeaveEventCond(asOf)}
   ${recordedBy===undefined?sql``:sql`and ev.occurred_at<=${recordedBy}::timestamptz`}
  order by ev.subject_employment_id, ev.occurred_at desc, ev.sequence desc`);
 return [...rows].map(row=>({employmentId:row.id,on:row.corrected_on,fields:INFORMATION_LEAVE_FIELDS.filter(field=>Array.isArray(row.fields)&&row.fields.includes(field))}));
}

/** A cohort writer owns its complete ordered subject set before any calculation. These are
 * nomination-only IDs; business facts are read afterward by the unchanged canonical engine.
 * Read-only previews do not acquire employment-exclusive ownership. */
async function lockLeaveCohortDependenciesTx(tx: Tx, ctx: SessionContext, scope: {
  employmentIds?: readonly string[]; companyIds?: readonly string[]; gradeIds?: readonly string[];
}, writes = true, snapshot = false): Promise<void> {
  // A preview (dry run) in its own READ ONLY REPEATABLE READ transaction reads one consistent snapshot of the
  // configuration, the access rules and every employee, and the database refuses any write it might attempt; it
  // takes no tenant lock at all, so a long preview never holds up an Access writer or a leave writer.
  if (!writes && snapshot) return;
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyReadConfigurationTx(tx, ctx.tenantId);
  if (!writes) return;
  const ids = scope.employmentIds?.slice(), companies = scope.companyIds?.slice(), grades = scope.gradeIds?.slice();
  const read = () => tx.select({ id: employment.id }).from(employment).where(and(
    ids !== undefined ? (ids.length ? inArray(employment.id, [...ids]) : sql`false`) : undefined,
    companies?.length ? inArray(employment.companyId, [...companies]) : undefined,
    grades?.length ? inArray(employment.gradeId, [...grades]) : undefined,
  )).orderBy(employment.id);
  const nominated = await read();
  if (!nominated.length) return;
  await lockLeaveDependenciesTx(tx, ctx.tenantId, nominated.map(row => row.id));
  const current = await read();
  if (JSON.stringify(nominated) !== JSON.stringify(current)) throw new LeaveDependencyUnavailable();
}

/** Actual request mutation interval. Resolve only the RLS-visible subject before ownership, then
 * reread that binding before the canonical owner takes its existing request/cancellation row locks. */
/** Exported for the Assistant's leave-change review (ADR-0151), which takes this same lock before comparing
 *  the reviewed values, so the comparison and the native write see one state. */
export async function lockLeaveRequestDependenciesTx(tx: Tx, ctx: SessionContext, requestId: string): Promise<void> {
  await readLeaveRequestWithDependenciesTx(tx, ctx, requestId, () =>
    tx.select({ employmentId: leaveRequest.employmentId }).from(leaveRequest)
      .where(eq(leaveRequest.id, requestId)).limit(1));
}

async function readLeaveRequestWithDependenciesTx<T extends { employmentId: string }>(
  tx: Tx, ctx: SessionContext, requestId: string, readCurrent: () => PromiseLike<readonly T[]>,
  sharedAccessHeld = false,
): Promise<T> {
  // Stays exclusive: approvals and cancellations lock the company's payroll batches FOR UPDATE NOWAIT
  // (app.leave_payroll_coverage, record_leave_payroll_effect) so they never wait behind the audit-chain lock.
  // Exclusivity is what keeps two decisions, or a decision and a clocking, from meeting there; shared, they
  // would refuse each other as busy. Revisit once the audit chain is sealed at commit.
  if (!sharedAccessHeld) await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyReadConfigurationTx(tx, ctx.tenantId);
  const [nominated] = await tx.select({ employmentId: leaveRequest.employmentId }).from(leaveRequest)
    .where(eq(leaveRequest.id, requestId)).limit(1);
  if (!nominated) throw new Error(LEAVE_NOT_VISIBLE);
  await lockLeaveDependenciesTx(tx, ctx.tenantId, [nominated.employmentId]);
  const [current] = await readCurrent();
  if (!current || current.employmentId !== nominated.employmentId) throw new LeaveDependencyUnavailable();
  return current;
}

/** 10420 — the refusals of a decision that say why the leave cannot be approved: a balance, a quota or limit, a
 * payroll period, a credit. An approver outside the reporting line, or a stand-in who cannot see the employee (10430), may
 * not see that, so they get one neutral sentence instead (LeaveOutsideApproverReviewError). A missing reject reason, a
 * step that moved on, a busy record and every authority refusal keep their own answer: they say nothing about the
 * employee. */
const concealedFromOutsideApprover = (error: unknown): boolean => [
  InsufficientLeaveBalanceError, EventLeaveQuotaExceededError, NegativeLeaveBalanceLimitExceededError, CombinedLeaveLimitExceededError,
  CombinedLeaveApplicationTooLongError, LeaveTypeApplicationTooLongError, LeaveYearApplicationLimitExceededError,
  LeaveInformationCorrectionReviewError, LeaveCancellationNotAllowedError, LeaveCancellationPeriodClosedError, LeavePayrollClosedError,
  ReplacementLeaveRestoreBlockedError, MarriageLeaveMaritalStatusWriteError,
].some((refusal) => error instanceof refusal);

/** 8c6b510b — an application locked for its decision, and whether it is decided date by date: asked in the statement that
 * locks it. The rows are written with the application, under the same row rule, so whoever sees it sees them. */
async function lockLeaveForDecisionTx(tx: Tx, leaveRequestId: string, noWait = false): Promise<LockedLeave | undefined> {
  const [locked] = await tx.select({
    req: leaveRequest,
    decidedByDate: sql<boolean>`exists(select 1 from leave_request_date requested_date where requested_date.leave_request_id = leave_request.id)`,
  }).from(leaveRequest).where(eq(leaveRequest.id, leaveRequestId)).limit(1).for('update', noWait ? { noWait } : {});
  return locked;
}
type LockedLeave = { req: typeof leaveRequest.$inferSelect; decidedByDate: boolean };

/** Decide a leave request. With a multi-step chain (2B-1) this advances the current step and only
 *  finalizes when the last step clears; a rejection at any step is terminal. Without a chain it is a
 *  single approval (the original behavior). */
export async function decideLeave(
  ctx: SessionContext,
  p: {
    leaveRequestId: string;
    /** Trusted server context; revalidated inside the locked decision transaction. */
    teamScope?: MyTeamQuery;
    decision: 'approved' | 'rejected';
    deciderEmploymentId?: string;
    // Partial Leave Approval (0131): a reason is MANDATORY whenever a date is rejected (so the employee knows
    // why). Enforced uniformly here for whole-request, single-day, half/hourly, and per-date-child rejections.
    rejectReason?: string;
    /** D5(b): the pending step the caller saw (null: no step rows). Stale ⇒ LeaveStaleStepError. */
    expectedStepIndex?: number | null;
  },
  existingTx?: Tx,
) {
  p = structuredClone(p);
  ctx = captureLeaveDecisionContext(ctx);
  // Partial Leave Approval (0131): refuse a blank reject reason BEFORE opening the transaction, so a missing
  // reason persists nothing (no status flip, no ledger row, no event). Trim to reject whitespace-only input.
  const rejectReason = p.rejectReason?.trim() || null;
  if (p.decision === 'rejected' && !rejectReason) throw new MissingRejectReasonError();
  return withLeaveTx(ctx, existingTx, (tx) => inLeaveDecisionTurnTx(tx, { task: 'leave.application', targetId: p.leaveRequestId, concealed: concealedFromOutsideApprover,
   lock: () => lockLeaveRequestDependenciesTx(tx, ctx, p.leaveRequestId), decide: async () => {
    const locked = await lockLeaveForDecisionTx(tx, p.leaveRequestId);
    if (!locked) throw new Error('leave request not found (or not visible)');
    const { req } = locked;
    if(p.teamScope)ctx=await assertMyTeamSubjectTx(tx,ctx,p.teamScope,req.employmentId);
    if (p.expectedStepIndex !== undefined && req.status !== 'pending') throw new LeaveStaleStepError();
    if (req.status !== 'pending') throw new Error(`leave request is already ${req.status}`);

    const steps = await tx
      .select()
      .from(leaveApprovalStep)
      .where(eq(leaveApprovalStep.leaveRequestId, req.id))
      .orderBy(asc(leaveApprovalStep.stepIndex));
    assertExpectedLeaveStep(req.status, steps, p.expectedStepIndex);

    return decideLeaveEffectTx(tx, ctx, p, rejectReason, locked, steps);
  } }));
}

/** One canonical effect owner for ordinary and human-reviewed decisions. Supplied rows are locked by
 * the caller in this SAME transaction; this is not an exported callback or generic effect executor. */
async function decideLeaveEffectTx(tx: Tx, ctx: SessionContext,
 p: { decision: 'approved' | 'rejected'; deciderEmploymentId?: string; expectedStepIndex?: number | null }, rejectReason: string | null,
 { req, decidedByDate }: LockedLeave, steps: (typeof leaveApprovalStep.$inferSelect)[], returnEventId = false,
 /** 60c7dca0 — Approve on Behalf: the acting record of a decision whose authority inLeaveOnBehalfTurn already proved.
  *  Absent for every ordinary decision, whose authority is asked here as before and then labelled. */
 onBehalf?: { acting: LeaveActing; steps: readonly (number | null)[] }) {
    // 8c6b510b — approved or rejected as a whole, its dates would keep waiting: refused here, where every whole decision passes.
    if (decidedByDate) throw new LeaveDecidedByDateError();
    // 60c7dca0 — how this decision is being taken, recorded on the step (or the request) and on the events. Read
    // while the step is still pending (inside the writer, after its authority passed), so it labels THIS step.
    let acting: LeaveActing | undefined = onBehalf?.acting;
    // Multi-step chain: decide the current step. r301 — the rule for WHICH step, WHO may clear it and WHAT
    // happens next lives in decideCurrentChainStep, shared with decideLeaveCancellation's copied chain, so
    // a cancellation walks its levels by this exact rule rather than a second copy of it.
    const stepOutcome = await decideCurrentChainStep(tx, ctx, {
      of: 'application',
      requestId: req.id,
      steps,
      subjectEmploymentId: req.employmentId,
      label: 'leave request',
      taskType: 'leave.application',
      decision: p.decision,
      expectedStepIndex: p.expectedStepIndex,
      stepsOnBehalf: onBehalf?.steps,
      writeStepDecision: async (closed) => {
        acting ??= await ordinaryLeaveActingTx(tx, ctx, req.id, closed.map((step) => step.stepIndex));
        await tx
          .update(leaveApprovalStep)
          .set({ status: p.decision, decidedByEmploymentId: p.deciderEmploymentId ?? null, decidedAt: sql`now()`,
            actingMode: acting.mode, onBehalfOfEmploymentId: acting.onBehalfOfEmploymentId, decidedByUserId: acting.userId })
          .where(inArray(leaveApprovalStep.id, closed.map((step) => step.id)));
      },
    });
    if (stepOutcome) {
      const { current, closed } = stepOutcome;
      if (stepOutcome.outcome === 'rejected') {
        // Partial Leave Approval (0131): stamp the mandatory reject reason onto the rejected event payload.
        const eventId = await finalizeLeaveRejection(tx, ctx, req, p.deciderEmploymentId, { step: current.stepIndex, ...closedStepsPayload(closed), kind: current.approverKind, rejectReason }, returnEventId, acting);
        return { status: 'rejected' as const, ...(returnEventId ? { eventId, stepId: current.id, stepIndex: current.stepIndex } : {}) };
      }
      if (stepOutcome.outcome === 'advanced') {
        const { next } = stepOutcome;
        const eventId = await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'leave-request',
          aggregateId: req.id,
          eventType: 'leave-request.step.approved',
          actor: actorOf(ctx),
          subjectEmploymentId: req.employmentId,
          payload: { step: current.stepIndex, ...closedStepsPayload(closed), kind: current.approverKind, nextKind: next.approverKind, ...leaveActingPayload(acting), ...outsideTurnPayload(tx, () => req) },
        }, { returnId: returnEventId });
        return { status: 'pending' as const, advancedTo: next.approverKind, ...(returnEventId ? { eventId, stepId: current.id, stepIndex: current.stepIndex } : {}) };
      }
      const eventId = await finalizeLeaveApproval(tx, ctx, req, p.deciderEmploymentId, undefined, false, undefined, undefined, returnEventId, acting);
      return { status: 'approved' as const, ...(returnEventId ? { eventId, stepId: current.id, stepIndex: current.stepIndex } : {}) };
    }

    // Single-step (no chain) — original behavior.
    if (!onBehalf) {
      await assertCanDecide(tx, ctx, req.employmentId, 'leave request', scopeOf('leave.application'));
      acting = await ordinaryLeaveActingTx(tx, ctx, req.id);
    }
    const eventId = p.decision === 'approved'
      ? await finalizeLeaveApproval(tx, ctx, req, p.deciderEmploymentId, undefined, false, undefined, undefined, returnEventId, acting)
      : await finalizeLeaveRejection(tx, ctx, req, p.deciderEmploymentId, { rejectReason }, returnEventId, acting);
    return { status: p.decision, ...(returnEventId ? { eventId, stepId: null, stepIndex: null } : {}) };
}

/** 60c7dca0 — the request's own acting columns (an application's, or since 11090 a cancellation's): written with the final decision; the step rows hold each level's. */
function actingColumnsOfRequest(acting: LeaveActing | undefined) {
  return acting ? { decidedActingMode: acting.mode, decidedOnBehalfOfEmploymentId: acting.onBehalfOfEmploymentId, decidedByUserId: acting.userId } : {};
}

/** What every on-behalf decision says: for whom, and which step the caller saw. */
type LeaveOnBehalfAct = {
  onBehalfOfEmploymentId: string;
  /** The pending step the caller saw (null: no step rows). Required: an on-behalf decision is always for a step. */
  expectedStepIndex: number | null;
};
/** What readLeaveRequestWithDependenciesTx says of a request the caller cannot see. */
const LEAVE_NOT_VISIBLE = 'leave request not found (or not visible)';
/** The request a decision is about, locked: a leave application, or a request to cancel approved leave. */
type LeaveOnBehalfSubject = {
  id: string; employmentId: string; status: string;
  /** Who filed the leave when it was not the employee. */
  submittedByUserId: string | null;
  steps: readonly LeaveStepState[];
  /** What the approver's notice says about it. */
  notice: { aggregateType: string; eventType: string; payload: Record<string, unknown> };
};
/** What the checks proved: the steps that ask the named approver, the acting record, and the acting person's own employment
 * ("approved by"). */
type LeaveOnBehalfTurn = { approverSteps: (number | null)[]; acting: LeaveActing; deciderEmploymentId?: string };

/**
 * Board 60c7dca0 — APPROVE ON BEHALF. An HR holder of `leave.approve_on_behalf` decides the CURRENT step of a pending
 * application for its unavailable named approver (bf9cab9e: in a level that asks everybody at once, that approver's steps
 * and nobody else's). This is the one owner of who may: `decide` then takes the decision through the same path as the
 * approver's own, for the whole application (decideLeaveOnBehalf), for its dates (decideLeaveDatesOnBehalf) or for a request
 * to cancel approved leave (decideLeaveCancellationOnBehalf, 8c6b510b). Human decisions still govern: this records a
 * person's decision, named as such.
 *
 * Refused, writing nothing (typed, so each screen can say why):
 *   - MissingRejectReasonError: a leave application, or one of its dates, rejected without its reason (before any read);
 *   - notFound: the request is invisible, does not exist, or is in a company where the caller lacks the key
 *     (one answer, so a company the caller may not act for is not revealed);
 *   - notPending: it is no longer pending; LeaveStaleStepError: the step the caller saw is no longer open;
 *   - self: the caller is the employee (Super Admin included);
 *   - submitter: the caller filed the leave on the employee's behalf (one person may not both file and approve it);
 *   - notApprover: the named employment is not an approver of an open step;
 *   - isApprover: the caller is that approver (decide it from Approvals as yourself).
 * The step (or the request, without steps) records acting_mode 'on_behalf', the approver it was decided for and the
 * acting user; the decision events carry the same; the approver gets an information-only notice. Why the person decides for the
 * approver is neither asked nor recorded (8c6b510b, revision 2).
 */
async function inLeaveOnBehalfTurn<S extends LeaveOnBehalfSubject, T>(
  supplied: SessionContext, input: LeaveOnBehalfAct,
  p: {
    of: 'application' | 'cancellation';
    /** What is decided, date by date where dates are; a rejection names its reason where one is asked for. */
    answers: readonly { decision: 'approved' | 'rejected'; rejectReason?: string | null }[]; reasonAsked: boolean;
    /** Takes the locks of the ordinary decision and reads the request under them. Null: not visible. */
    lock: (tx: Tx, ctx: SessionContext) => Promise<S | null>;
    decide: (tx: Tx, ctx: SessionContext, subject: S, turn: LeaveOnBehalfTurn) => Promise<T>;
  },
): Promise<T> {
  const act = { onBehalfOfEmploymentId: input.onBehalfOfEmploymentId, expectedStepIndex: input.expectedStepIndex }, ctx = captureLeaveDecisionContext(supplied);
  if (!ctx.userId) throw new LeaveOnBehalfError('notAllowed');
  if (p.reasonAsked && p.answers.some((d) => d.decision === 'rejected' && !d.rejectReason)) throw new MissingRejectReasonError();
  if (!p.answers.length || p.answers.some((d) => d.decision !== 'approved' && d.decision !== 'rejected')) throw new LeaveOnBehalfError('invalid');
  return withTenant(ctx, async (tx) => {
    // No key anywhere: refused as such, before anything about the request is read. Key held but not for this
    // employee's company: below, the same answer as no request.
    const companies = await leaveOnBehalfCompaniesTx(tx, ctx, 'approve');
    if (!companies.length) throw new LeaveOnBehalfError('notAllowed');
    const locked = await p.lock(tx, ctx).catch((e: unknown) => {
      if (e instanceof Error && e.message === LEAVE_NOT_VISIBLE) return null;
      throw e;
    });
    if (!locked) throw new LeaveOnBehalfError('notFound');
    const [subject] = await tx.select({ personId: employment.personId, companyId: employment.companyId })
      .from(employment).where(eq(employment.id, locked.employmentId)).limit(1);
    if (!subject || !companies.some((c) => c.id === subject.companyId)) throw new LeaveOnBehalfError('notFound');
    if (locked.status !== 'pending') throw new LeaveOnBehalfError('notPending');
    if (ctx.personId != null && subject.personId === ctx.personId) throw new LeaveOnBehalfError('self');
    if (locked.submittedByUserId != null && locked.submittedByUserId === ctx.userId) throw new LeaveOnBehalfError('submitter');
    assertExpectedLeaveStep(locked.status, locked.steps, act.expectedStepIndex);
    const approvers = await currentLeaveApproversTx(tx, locked.id, p.of);
    const named = approvers.find((a) => a.approverEmploymentId === act.onBehalfOfEmploymentId);
    if (!named) throw new LeaveOnBehalfError('notApprover');
    if (ctx.personId != null && named.personId === ctx.personId) throw new LeaveOnBehalfError('isApprover');
    // "Approved by" names the acting person: their own employment, the one in the employee's company first.
    const [me] = ctx.personId
      ? await tx.select({ id: employment.id }).from(employment).where(eq(employment.personId, ctx.personId))
        .orderBy(sql`(${employment.companyId}=${subject.companyId}::uuid) desc`, sql`(${employment.terminatedOn} is null) desc`, desc(employment.hiredOn), asc(employment.id)).limit(1)
      : [];
    const result = await p.decide(tx, ctx, locked, {
      approverSteps: approvers.filter((a) => a.personId === named.personId).map((a) => a.stepIndex),
      acting: { mode: 'on_behalf', onBehalfOfEmploymentId: named.approverEmploymentId, userId: ctx.userId ?? null },
      deciderEmploymentId: me?.id,
    });
    // Information only: the approver it was decided for learns that it was, and by whom. The employee's own
    // notices (approved / rejected) are the ordinary ones, unchanged.
    const [first] = p.answers;
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: locked.notice.aggregateType,
      aggregateId: locked.id,
      eventType: locked.notice.eventType,
      actor: actorOf(ctx),
      subjectEmploymentId: named.approverEmploymentId,
      payload: {
        // 8c6b510b — 'mixed': some dates approved and some rejected in one decision.
        decision: p.answers.every((d) => d.decision === first.decision) ? first.decision : 'mixed',
        employmentId: locked.employmentId,
        step: named.stepIndex,
        actingMode: 'on_behalf',
        onBehalfOfEmploymentId: named.approverEmploymentId,
        deciderEmploymentId: me?.id ?? null,
        ...locked.notice.payload,
      },
    });
    return result;
  });
}

/** A leave application for an on-behalf decision, under the locks decideLeave takes. */
async function lockLeaveOnBehalfApplicationTx(tx: Tx, ctx: SessionContext, leaveRequestId: string) {
  await lockLeaveRequestDependenciesTx(tx, ctx, leaveRequestId);
  const locked = await lockLeaveForDecisionTx(tx, leaveRequestId);
  if (!locked) return null;
  const { req } = locked, steps = await tx.select().from(leaveApprovalStep).where(eq(leaveApprovalStep.leaveRequestId, req.id)).orderBy(asc(leaveApprovalStep.stepIndex));
  return { id: req.id, employmentId: req.employmentId, status: req.status, submittedByUserId: req.submittedByUserId, steps, locked,
    notice: { aggregateType: 'leave-request', eventType: 'leave-request.on-behalf-decided', payload: { leaveTypeId: req.leaveTypeId, startDate: req.startDate, endDate: req.endDate } } };
}

/** Decide the whole application for its approver. One that is decided date by date is refused (LeaveDecidedByDateError). */
export function decideLeaveOnBehalf(ctx: SessionContext, input: LeaveOnBehalfAct & { leaveRequestId: string; decision: 'approved' | 'rejected'; rejectReason?: string }) {
  const p = structuredClone(input), rejectReason = p.rejectReason?.trim() || null;
  return inLeaveOnBehalfTurn(ctx, p, { of: 'application', answers: [{ decision: p.decision, rejectReason }], reasonAsked: true,
    lock: (tx, actor) => lockLeaveOnBehalfApplicationTx(tx, actor, p.leaveRequestId),
    decide: (tx, actor, { locked, steps }, turn) => decideLeaveEffectTx(tx, actor,
      { decision: p.decision, expectedStepIndex: p.expectedStepIndex, deciderEmploymentId: turn.deciderEmploymentId },
      rejectReason, locked, steps, false, { acting: turn.acting, steps: turn.approverSteps }) });
}

/** 8c6b510b — decide the dates of an application that is decided date by date, as its approver does in the Review dates window
 * (decideLeaveDates): each date approved, or rejected with its own reason, in one transaction. An application without dates,
 * a date that is not one of its own and a date named twice are refused; a date somebody decided meanwhile makes it stale. */
export function decideLeaveDatesOnBehalf(ctx: SessionContext, input: LeaveOnBehalfAct & { leaveRequestId: string; decisions: { leaveDate: string; decision: 'approved' | 'rejected'; rejectReason?: string }[] }) {
  const p = structuredClone(input), decisions = p.decisions.map((d) => ({ leaveDate: d.leaveDate, decision: d.decision, rejectReason: d.rejectReason?.trim() || null }));
  return inLeaveOnBehalfTurn(ctx, p, { of: 'application', answers: decisions, reasonAsked: true,
    lock: (tx, actor) => lockLeaveOnBehalfApplicationTx(tx, actor, p.leaveRequestId),
    decide: async (tx, actor, { locked }, turn) => {
      const status = new Map((await tx.select({ leaveDate: leaveRequestDate.leaveDate, status: leaveRequestDate.status }).from(leaveRequestDate)
        .where(eq(leaveRequestDate.leaveRequestId, locked.req.id))).map((d) => [d.leaveDate, d.status]));
      if (new Set(decisions.map((d) => d.leaveDate)).size !== decisions.length || decisions.some((d) => !status.has(d.leaveDate))) throw new LeaveOnBehalfError('invalid');
      if (decisions.some((d) => status.get(d.leaveDate) !== 'pending')) throw new LeaveStaleStepError();
      return decideLeaveDatesEffectTx(tx, actor, locked.req, decisions, turn.deciderEmploymentId, turn.acting);
    } });
}

/** 8c6b510b — decide a request to cancel approved leave for its approver: the checks above, then decideLeaveCancellation's own
 * effect. As in Approvals, a rejection asks for no reason, so none is recorded. */
export function decideLeaveCancellationOnBehalf(ctx: SessionContext, input: LeaveOnBehalfAct & { cancellationRequestId: string; decision: 'approved' | 'rejected' }) {
  const p = structuredClone(input);
  return inLeaveOnBehalfTurn(ctx, p, { of: 'cancellation', answers: [{ decision: p.decision }], reasonAsked: false,
    lock: async (tx, actor) => {
      const leaveRequestId = await lockLeaveCancellationDependenciesTx(tx, actor, p.cancellationRequestId);
      const locked = leaveRequestId === null ? null : await lockLeaveCancellationForDecisionTx(tx, leaveRequestId, p.cancellationRequestId);
      if (!locked) return null;
      const { cr, leave } = locked, steps = await tx.select().from(leaveCancellationStep).where(eq(leaveCancellationStep.cancellationRequestId, cr.id)).orderBy(asc(leaveCancellationStep.stepIndex));
      return { id: cr.id, employmentId: cr.employmentId, status: cr.status, submittedByUserId: leave.submittedByUserId, steps, cr,
        notice: { aggregateType: 'leave-cancellation-request', eventType: 'leave-cancellation.on-behalf-decided',
          payload: { leaveRequestId: cr.leaveRequestId, leaveTypeId: leave.leaveTypeId, cancelDates: cr.cancelDates } } };
    },
    decide: (tx, actor, { cr, steps }, turn) => decideLeaveCancellationEffectTx(tx, actor,
      { decision: p.decision, expectedStepIndex: p.expectedStepIndex, deciderEmploymentId: turn.deciderEmploymentId }, cr, steps, { acting: turn.acting, steps: turn.approverSteps }) });
}

/** UNMOUNTED reviewed assigned-work source. IDs nominate only; canonical authority is checked
 * BEFORE private request facts or subject/row ownership. The enclosing human command owns this Tx. */
export type ReviewedLeaveDecisionSelection = { leaveRequestId: string;
 /** The step the person decides (null: a request without steps). Left out by a caller that did not choose one: the review
  * then names the step this person's decision closes, and the decision itself must name it. */
 currentStepId?: string | null;
 decision: 'approved' | 'rejected'; rejectReason: string | null };
const captureLeaveDecisionContext = (ctx: SessionContext): SessionContext => ({ ...ctx,
 roles: ctx.roles?.slice(), grants: ctx.grants?.map(g => ({ ...g })) });
export async function lockReviewedLeaveDecisionSourceTx(tx: Tx, supplied: SessionContext, selection: {leaveRequestId:string;currentStepId?:string|null}, mode:'pending'|'recorded') {
 const ctx = captureLeaveDecisionContext(supplied), p = structuredClone(selection);
 await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
 await assertAssignedWorkPrincipalTx(tx, ctx);
 await lockLeaveDependencyReadConfigurationTx(tx, ctx.tenantId);
 const nominate = async () => {
  const [row] = await tx.select({ id: leaveRequest.id, employmentId: leaveRequest.employmentId, status: leaveRequest.status })
   .from(leaveRequest).where(eq(leaveRequest.id, p.leaveRequestId)).limit(1);
  if (!row || mode==='pending' && row.status !== 'pending') throw new Error('Leave decision source unavailable');
  const steps = await tx.select(chainStepColumns).from(leaveApprovalStep).where(eq(leaveApprovalStep.leaveRequestId, row.id)).orderBy(asc(leaveApprovalStep.stepIndex), asc(leaveApprovalStep.id));
  // bf9cab9e — the steps a pending decision closes. It names the first of them, as pendingLeaveDecisionChoiceMetadataTx gives it.
  const open = mode==='pending' ? openLeaveSteps(steps) : [];
  const closing = open.length < 2 ? open : await chooseOpenLeaveStepsTx(tx, ctx, { of: 'application', requestId: row.id, steps,
   subjectEmploymentId: row.employmentId, label: 'leave request', taskType: 'leave.application' });
  const current = mode==='pending'?closing[0]:steps.find(step=>step.id===p.currentStepId);
  if (steps.length && !current || p.currentStepId !== undefined && (current?.id ?? null) !== p.currentStepId || mode==='recorded' && current?.status==='pending') throw new Error('Leave decision source changed');
  if (current) await assertCanDecideLeaveStep(tx, ctx, row.employmentId, current.approverKind, 'leave request', current.approverEmploymentId, current.approverAlternates);
  else await assertCanDecide(tx, ctx, row.employmentId, 'leave request', scopeOf('leave.application'));
  const permittedSteps = await tx.select().from(leaveApprovalStep).where(eq(leaveApprovalStep.leaveRequestId, row.id)).orderBy(asc(leaveApprovalStep.stepIndex), asc(leaveApprovalStep.id));
  return { row, steps: permittedSteps, closes: closing.map(step => step.id) };
 };
 const before = await nominate();
 await lockLeaveDependenciesTx(tx, ctx.tenantId, [before.row.employmentId]);
 // NOWAIT is reviewed-only. Ordinary decision waiting/return semantics remain unchanged.
 const locked = await lockLeaveForDecisionTx(tx, p.leaveRequestId, true), req = locked?.req;
 if (!req || req.employmentId !== before.row.employmentId) throw new Error('Leave decision source changed');
 await tx.select({ id: leaveApprovalStep.id }).from(leaveApprovalStep).where(eq(leaveApprovalStep.leaveRequestId, req.id)).orderBy(asc(leaveApprovalStep.stepIndex), asc(leaveApprovalStep.id)).for('update', { noWait: true });
 const after = await nominate();
 if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Leave decision source changed');
 const [subject]=await tx.execute<{personId:string;companyId:string}>(sql`select person_id as "personId",company_id as "companyId" from app.delegated_approval_subject(${req.employmentId}::uuid,'leave','leave.application')`);
 if(!subject)throw new Error('Leave decision subject unavailable');
 return {ctx,req,decidedByDate:locked.decidedByDate,steps:after.steps,closes:after.closes,subject};
}
async function reviewedLeaveDecisionPreflightTx(tx: Tx, supplied: SessionContext, selection: ReviewedLeaveDecisionSelection) {
 const asked=structuredClone(selection),owned=await lockReviewedLeaveDecisionSourceTx(tx,supplied,asked,'pending'),{ctx,req,closes}=owned,after={steps:owned.steps};
 // The step is named here when the caller left it out, and the digest reads the same either way.
 const p={leaveRequestId:asked.leaveRequestId,currentStepId:closes[0]??null,decision:asked.decision,rejectReason:asked.rejectReason};
 if (p.decision === 'rejected' && !p.rejectReason?.trim() || p.decision === 'approved' && p.rejectReason !== null) throw new MissingRejectReasonError();
 const [type] = await tx.select({ id: leaveType.id, name: leaveType.name, balanceSourceTypeId: leaveType.balanceSourceTypeId }).from(leaveType).where(eq(leaveType.id, req.leaveTypeId)).limit(1);
 if (!type) throw new Error('Leave decision type unavailable');
 const balance = await leaveBalance(tx, req.employmentId, type.balanceSourceTypeId ?? req.leaveTypeId);
 const versions = await tx.execute(sql`select q.xmin::text as request_version, t.xmin::text as type_version,
  (select jsonb_agg(jsonb_build_array(s.id,s.xmin::text) order by s.step_index,s.id) from public.leave_approval_step s where s.leave_request_id=q.id) as step_versions
  from public.leave_request q join public.leave_type t on t.id=q.leave_type_id where q.id=${req.id}::uuid`);
 const current = after.steps.find(step => step.id === p.currentStepId);
 const review = { leaveRequestId: req.id, employmentId: req.employmentId, leaveTypeId: req.leaveTypeId,
  leaveTypeName: type.name, startDate: req.startDate, endDate: req.endDate, days: req.days,
  durationType: req.durationType, hours: req.hours, fromTime: req.fromTime, toTime: req.toTime,
  applicantReason: req.reason, employeeRemark: req.employeeRemark,
  currentStepId: current?.id ?? null, stepIndex: current?.stepIndex ?? null,
  decision: p.decision, rejectReason: p.rejectReason,
  outcome: p.decision === 'rejected' ? 'rejection_if_confirmed' as const : after.steps.some(step => step.status === 'pending' && !closes.includes(step.id)) ? 'step_decision_if_confirmed' as const : 'approval_if_native_checks_pass' as const };
 const reviewedDigest = createHash('sha256').update(JSON.stringify(['reviewed-leave-decision:v1',
  { tenantId: ctx.tenantId, userId: ctx.userId, personId: ctx.personId ?? null }, p, req, after.steps, versions, balance, review])).digest('hex');
 return { ctx, p, locked: { req, decidedByDate: owned.decidedByDate }, steps: after.steps, review: { ...review, reviewedDigest } };
}
export async function prepareReviewedLeaveDecisionTx(tx: Tx, ctx: SessionContext, p: ReviewedLeaveDecisionSelection) {
 return (await reviewedLeaveDecisionPreflightTx(tx, ctx, p)).review;
}
/** `deciderEmploymentId` is the employment the confirming approver or delegate decides through, resolved by the caller
 * as /approvals and mobile approvals resolve it (core/read.ts myEmployment). It is stamped as decided_by_employment_id
 * on the step and, at the final decision, the request, so "Approved by", the approver filter and the employee's own
 * trail name the person. It is not part of the reviewed digest. */
export async function decideReviewedLeaveTx(tx: Tx, ctx: SessionContext, p: ReviewedLeaveDecisionSelection, reviewedDigest: string,
 deciderEmploymentId?: string | null) {
 const prepared = await reviewedLeaveDecisionPreflightTx(tx, ctx, p);
 if (prepared.review.reviewedDigest !== reviewedDigest) throw new Error('Leave decision review changed');
 const effect = await decideLeaveEffectTx(tx, prepared.ctx, { decision: prepared.p.decision, ...(deciderEmploymentId ? { deciderEmploymentId } : {}) }, prepared.p.rejectReason,
  prepared.locked, prepared.steps, true);
 if (!effect.eventId) throw new Error('Leave decision event unavailable');
 const reference = await readReviewedLeaveDecisionReferenceTx(tx, prepared.ctx, { leaveRequestId: prepared.locked.req.id, decisionEventId: effect.eventId, decisionStepId: effect.stepId ?? null });
 if (!reference || reference.currentStatus !== effect.status || reference.decision !== prepared.p.decision) throw new Error('Leave decision canonical reference unavailable');
 return reference;
}
/** Exact original-actor/native event plus current permitted request status, never repeats an effect.
 * Historical step snapshot authorizes its own recorded decision, not the next person's task. */
export async function readReviewedLeaveDecisionReferenceTx(tx: Tx, supplied: SessionContext,
 reference: { leaveRequestId: string; decisionEventId: string; decisionStepId: string | null }) {
 const p=structuredClone(reference),owned=await lockReviewedLeaveDecisionSourceTx(tx,supplied,{leaveRequestId:p.leaveRequestId,currentStepId:p.decisionStepId},'recorded'),{ctx,steps}=owned,row={employmentId:owned.req.employmentId,status:owned.req.status};
 const step=steps.find(s=>s.id===p.decisionStepId);
 const [event] = await tx.execute<{ eventType: string }>(sql`select d.event_type as "eventType" from public.domain_event d
  join public.leave_request q on q.id=d.aggregate_id and q.tenant_id=d.tenant_id
  left join public.leave_approval_step s on s.id=${p.decisionStepId}::uuid and s.leave_request_id=q.id
  where d.id=${p.decisionEventId}::uuid and q.id=${p.leaveRequestId}::uuid and d.tenant_id=${ctx.tenantId}::uuid
   and d.actor_type='user' and d.actor_id=${ctx.userId}::uuid and d.aggregate_type='leave-request'
   and d.subject_employment_id=q.employment_id and d.event_type in ('leave-request.approved','leave-request.rejected','leave-request.step.approved')
   and d.occurred_at=coalesce(s.decided_at,q.decided_at)
   and (s.id is null or s.status=case when d.event_type='leave-request.rejected' then 'rejected'::public.leave_request_status else 'approved'::public.leave_request_status end)
   and (d.event_type not in ('leave-request.step.approved','leave-request.rejected') or s.id is null or (d.payload->>'step')::integer=s.step_index)
   and (d.event_type<>'leave-request.approved' or s.id is null or not exists(select 1 from public.leave_approval_step later where later.leave_request_id=q.id
    and (later.status='pending' or later.step_index>s.step_index and (later.open_together and s.open_together and later.level_index=s.level_index) is not true)))`);
 if (!event) return null;
 return { leaveRequestId: p.leaveRequestId, employmentId: row.employmentId, decisionEventId: p.decisionEventId,
  decisionStepId: p.decisionStepId, stepIndex: step?.stepIndex ?? null,
  decision: event.eventType === 'leave-request.rejected' ? 'rejected' as const : 'approved' as const, currentStatus: row.status };
}

// ═════════════ Partial Leave Approval — single-request per-date decision (ADR-0068) ═════════════

/** ADR-0068 §4A — the set of EFFECTIVELY-APPROVED leave dates per employment in [from, to]. This is the ONE
 *  authority every span consumer (attendance daily+monthly, roster onLeave, plannedAbsences, unpaid payroll)
 *  reads so a per-date request's interior REJECTED dates never count as leave anywhere. Semantics:
 *   - a request WITHOUT leave_request_date rows → expand [start,end] where the REQUEST status='approved'
 *     (the unchanged, cheap whole-span behaviour — full_day only, mirroring the consumers' existing filter);
 *   - a request WITH leave_request_date rows → the individual leave_dates whose ROW status='approved'.
 *  One SQL: LEFT JOIN leave_request_date and COALESCE(row status, request status). generate_series expands
 *  the whole-span (no-child) case to individual dates so the caller always gets a flat Set<date> per emp.
 *  full_day filter matches the consumers (half/hourly are worked partial days, never "on leave"). */
async function approvedLeaveCalendarPresence(
  tx: Tx,
  empIds: string[],
  from: string,
  to: string,
  fullDayOnly: boolean,
  status: 'approved' | 'pending' = 'approved',
  pre?: CalendarWindowInputs | null,
): Promise<Map<string, Map<string, 'full_day' | 'part_day'>>> {
  const out = new Map<string, Map<string, 'full_day' | 'part_day'>>();
  if (empIds.length === 0) return out;
  // The reader groups by employment and date, so each date's presence depends on that date alone. Inside a shared
  // snapshot with a declared wider window for this one employment (db/shared-read.ts), every presence of the window is
  // read once per status and each caller keeps its own dates and full-day filter, in the same order.
  // Both statuses of the window come from one statement: each status is the same reader's own call. The window's rows
  // come from the one calendar window statement (core/calendar-window-inputs.ts) whenever it holds them, or from rows a
  // card already read for this transaction and employment (`pre`); otherwise from this reader's own window statement.
  const wide = empIds.length === 1 ? sharedReadWindow(tx, empIds[0], from, to) : null;
  const preloaded = empIds.length === 1 && pre?.presence && pre.answers(tx, empIds[0], from, to) ? pre.presence[status] : null;
  const windowed = preloaded ?? (wide && !stagedHomeReads() ? await sharedCalendarWindowInputs(tx, empIds[0], wide)
    .then(inputs => inputs.presence && inputs.answers(tx, empIds[0], from, to) ? inputs.presence[status] : null).catch(() => null) : null);
  const all = windowed ?? (wide ? await sharedSnapshotValue(tx, 'leaveCalendarPresence|' + empIds[0] + '|' + wide.from + '|' + wide.to,
    () => leaveCalendarPresenceWindowRows(tx, empIds[0], wide.from, wide.to)).then(rows => rows[status]).catch(() => null) : null);
  const rows = all ? all.filter(row => row.date >= from && row.date <= to && (!fullDayOnly || row.presence === 'full_day'))
    : await leaveCalendarPresenceRows(tx, empIds, from, to, fullDayOnly, status);
  // b19e17cd Stage 2: a display shows the edge date of a full-day request as a half day; absence relief (fullDayOnly,
  // approvedLeaveDates) keeps the function's own full day, so nothing it relieves moves (core/leave-edge-presence.ts).
  for(const row of rows){
   let dates=out.get(row.employmentId);if(!dates)out.set(row.employmentId,(dates=new Map()));
   dates.set(row.date,fullDayOnly?row.presence:displayedLeavePresence(row.presence,row.edge));
  }
  return out;
}

async function leaveCalendarPresenceRows(tx: Tx, empIds: string[], from: string, to: string, fullDayOnly: boolean, status: 'approved' | 'pending') {
  // Preserve the established child-date/span distinction in one INVOKER reader. A purpose-bound
  // Home projection may compose it without granting coworkers access to the underlying leave rows.
  return await tx.execute(sql`SELECT p.employment_id::text AS "employmentId",p.on_date::text AS date,p.presence,
    ${fullDayOnly?sql`false`:leaveEdgePresenceFlagSql('p',status)} AS edge
   FROM app.leave_calendar_presence(${JSON.stringify(empIds)}::jsonb,${from}::date,${to}::date,${status}) p
   WHERE (${!fullDayOnly} OR p.presence='full_day') ORDER BY p.employment_id,p.on_date`) as unknown as {employmentId:string;date:string;presence:'full_day'|'part_day';edge:boolean}[];
}

/** leaveCalendarPresenceRows as one jsonb array inside a bundled statement (the Home greeting's own facts,
 *  docs/adr/2026-11-10-home-request-read-scope.md decision 13): the same reader call, filter, projection and order. */
export function leaveCalendarPresenceRowsJsonSql(empIds: string[], from: string, to: string, fullDayOnly: boolean, status: 'approved' | 'pending' = 'approved'): SQL {
  // A display (fullDayOnly false) shows an edge date as a half day, as approvedLeaveCalendarPresence does.
  const presence = fullDayOnly ? sql`p.presence` : sql`CASE WHEN p.presence='full_day' AND ${leaveEdgePresenceFlagSql('p', status)} THEN 'part_day' ELSE p.presence END`;
  return sql`(SELECT coalesce(jsonb_agg(jsonb_build_object('employmentId',p.employment_id::text,'date',p.on_date::text,'presence',${presence}) ORDER BY p.employment_id,p.on_date),'[]'::jsonb)
   FROM app.leave_calendar_presence(${JSON.stringify(empIds)}::jsonb,${from}::date,${to}::date,${status}) p
   WHERE (${!fullDayOnly} OR p.presence='full_day'))`;
}
/** approvedLeavePresenceByEmploymentTx's map over rows read by leaveCalendarPresenceRowsJsonSql (fullDayOnly false,
 *  approved), built by the same loop. A row in another form refuses rather than decoding to a nearby value. */
export function approvedLeavePresenceFromRows(value: unknown): Map<string, Map<string, 'full_day' | 'part_day'>> {
  if (!Array.isArray(value)) throw new Error('Bundled leave presence is not a row array.');
  const out = new Map<string, Map<string, 'full_day' | 'part_day'>>();
  for (const raw of value as { employmentId: unknown; date: unknown; presence: unknown }[]) {
    if (typeof raw.employmentId !== 'string' || typeof raw.date !== 'string' || (raw.presence !== 'full_day' && raw.presence !== 'part_day'))
      throw new Error('A bundled leave presence row is malformed.');
    let dates = out.get(raw.employmentId); if (!dates) out.set(raw.employmentId, (dates = new Map()));
    dates.set(raw.date, raw.presence);
  }
  return out;
}

async function leaveCalendarPresenceWindowRows(tx: Tx, employmentId: string, from: string, to: string) {
  const ids = JSON.stringify([employmentId]);
  const rows = await tx.execute(sql`SELECT status,employment_id::text AS "employmentId",on_date::text AS date,presence,edge FROM (
   SELECT 'approved' AS status,p.*,${leaveEdgePresenceFlagSql('p','approved')} AS edge,1 AS part FROM app.leave_calendar_presence(${ids}::jsonb,${from}::date,${to}::date,'approved') p
   UNION ALL
   SELECT 'pending' AS status,p.*,${leaveEdgePresenceFlagSql('p','pending')} AS edge,2 AS part FROM app.leave_calendar_presence(${ids}::jsonb,${from}::date,${to}::date,'pending') p
  ) both_statuses ORDER BY part,employment_id,on_date`) as unknown as {status:'approved'|'pending';employmentId:string;date:string;presence:'full_day'|'part_day';edge:boolean}[];
  const strip = (status: 'approved' | 'pending') => rows.filter(row => row.status === status).map(({ employmentId, date, presence, edge }) => ({ employmentId, date, presence, edge }));
  return { approved: strip('approved'), pending: strip('pending') };
}

/** Existing Attendance/Payroll consumers exclude partial days from full-day absence relief. */
async function approvedLeaveDates(tx: Tx, empIds: string[], from: string, to: string, pre?: CalendarWindowInputs | null): Promise<Map<string, Set<string>>> {
  // fullDayOnly: the edge date of a half-day-edge request stays a relieved full day here (b19e17cd, D3).
  const presence = await approvedLeaveCalendarPresence(tx, empIds, from, to, true, 'approved', pre);
  return new Map([...presence].map(([id, dates]) => [id, new Set(dates.keys())]));
}

/** Privacy-minimal calendar presence, including partial days. No leave type, reason or medical facts. `pre`: the
 *  calendar window a Home card already read for this transaction and employment (core/calendar-window-inputs.ts). */
export function approvedLeavePresenceByEmploymentTx(tx: Tx, employmentIds: string[], from: string, to: string, pre?: CalendarWindowInputs | null) {
  return approvedLeaveCalendarPresence(tx, employmentIds, from, to, false, 'approved', pre);
}

/** Bounded calendar statuses through the same child-date/span semantics as approved absence.
 * Pending dates never relieve absence. No reason, type, medical fact or approval body is selected.
 * The caller must establish the permitted subjects before entering this transaction helper. */
export async function leaveCalendarPresenceByEmploymentTx(tx:Tx,employmentIds:string[],from:string,to:string,pre?:CalendarWindowInputs|null){
 calendarWindowDates(from,to);
 const [approved,pending]=await Promise.all([
  approvedLeaveCalendarPresence(tx,employmentIds,from,to,false,'approved',pre),
  approvedLeaveCalendarPresence(tx,employmentIds,from,to,false,'pending',pre),
 ]);
 return {approved,pending};
}

/** Earliest approved presence from today, through the same per-date/whole-span distinction above.
 * Do not expand an unbounded future span or publish private request/type/medical context. An approved
 * cancellation removes its actual dates through the existing writer before this projection reads them.
 */
export async function nextApprovedLeavePresenceTx(tx:Tx,employmentId:string,today:string):Promise<{
 requestId:string;date:string;duration:'full_day'|'part_day';
}|null>{
 const rows=await tx.execute(nextApprovedLeavePresenceSql(employmentId,today));
 return (rows as unknown as {requestId:string;date:string;duration:'full_day'|'part_day'}[])[0]??null;
}
/** The statement above, also carried unchanged inside the bundled own leave inputs (core/own-leave-inputs.ts). */
export function nextApprovedLeavePresenceSql(employmentId:string,today:string){
 return sql`
  SELECT candidate."requestId",candidate.date,candidate.duration FROM (
   SELECT ${leaveRequest.id} AS "requestId",${leaveRequestDate.leaveDate}::text AS date,
    CASE WHEN ${leaveRequest.durationType}<>'full_day' THEN 'part_day'
     WHEN ${leaveRequest.halfDayEdge} IN ('first','both') AND ${leaveRequestDate.leaveDate}=${leaveRequest.startDate} THEN 'part_day'
     WHEN ${leaveRequest.halfDayEdge} IN ('last','both') AND ${leaveRequestDate.leaveDate}=${leaveRequest.endDate} THEN 'part_day'
     ELSE 'full_day' END AS duration
   FROM ${leaveRequestDate} INNER JOIN ${leaveRequest} ON ${leaveRequest.id}=${leaveRequestDate.leaveRequestId}
   WHERE ${leaveRequest.employmentId}=${employmentId}::uuid AND ${leaveRequestDate.status}='approved'
    AND ${leaveRequestDate.leaveDate}>=${today}::date
   UNION ALL
   SELECT ${leaveRequest.id} AS "requestId",greatest(${leaveRequest.startDate},${today}::date)::text AS date,
    -- b19e17cd Stage 2: the edge date of a full-day request is a half day.
    CASE WHEN ${leaveRequest.durationType}<>'full_day' THEN 'part_day'
     WHEN ${leaveRequest.halfDayEdge} IN ('first','both') AND greatest(${leaveRequest.startDate},${today}::date)=${leaveRequest.startDate} THEN 'part_day'
     WHEN ${leaveRequest.halfDayEdge} IN ('last','both') AND greatest(${leaveRequest.startDate},${today}::date)=${leaveRequest.endDate} THEN 'part_day'
     ELSE 'full_day' END AS duration
   FROM ${leaveRequest} WHERE ${leaveRequest.employmentId}=${employmentId}::uuid AND ${leaveRequest.status}='approved'
    AND ${leaveRequest.endDate}>=${today}::date
    AND NOT EXISTS(SELECT 1 FROM ${leaveRequestDate} WHERE ${leaveRequestDate.leaveRequestId}=${leaveRequest.id})
  ) candidate ORDER BY candidate.date,candidate."requestId" LIMIT 1`;
}

/** ADR-0068 §4A (exported for the span consumers in attendance/roster/read). See approvedLeaveDates. */
export { approvedLeaveDates };

/** ADR-0068 §4D — decide ONE requested date of a per-date-approval request in the request detail view. The
 *  request itself stays a single inbox row; each date is approved/rejected here. Reject requires a reason
 *  (MissingRejectReasonError, enforced before the transaction). No ledger effect per date — the balance gate +
 *  single ledger debit run once at finalization (§4E) when no pending dates remain. Single-step only (reuses
 *  assertCanDecide), which §4C guarantees because per-date rows are only created for single-step companies. */
export async function decideLeaveDate(
  ctx: SessionContext,
  p: {
    leaveRequestId: string;
    leaveDate: string;
    decision: 'approved' | 'rejected';
    deciderEmploymentId?: string;
    rejectReason?: string;
  },
) {
  const rejectReason = p.rejectReason?.trim() || null;
  if (p.decision === 'rejected' && !rejectReason) throw new MissingRejectReasonError();
  return withTenant(ctx, (tx) => inLeaveDecisionTurnTx(tx, { task: 'leave.application', targetId: p.leaveRequestId, concealed: concealedFromOutsideApprover,
   lock: () => lockLeaveRequestDependenciesTx(tx, ctx, p.leaveRequestId), decide: async () => {
    const [req] = await tx.select().from(leaveRequest).where(eq(leaveRequest.id, p.leaveRequestId)).limit(1).for('update');
    if (!req) throw new Error('leave request not found (or not visible)');
    if (req.status !== 'pending') throw new Error(`leave request is already ${req.status}`);
    // Single-step authority (§4C): per-date rows only exist for one-level chains. d2736b4c: that one level's
    // own approver decides when it is not a plain Direct Superior (assertCanDecidePerDateTx).
    await assertCanDecidePerDateTx(tx, ctx, req);

    const [row] = await tx
      .select()
      .from(leaveRequestDate)
      .where(and(eq(leaveRequestDate.leaveRequestId, req.id), eq(leaveRequestDate.leaveDate, p.leaveDate)))
      .limit(1);
    if (!row) throw new Error('leave date not found on this request');
    if (row.status !== 'pending') throw new Error(`leave date is already ${row.status}`);

    await tx
      .update(leaveRequestDate)
      .set({
        status: p.decision,
        rejectReason: p.decision === 'rejected' ? rejectReason : null,
        decidedByEmploymentId: p.deciderEmploymentId ?? null,
        decidedAt: sql`now()`,
      })
      .where(eq(leaveRequestDate.id, row.id));
    // Substrate: the per-date write is audited by this event on the leave-request aggregate.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-request',
      aggregateId: req.id,
      eventType: 'leave-request.date.decided',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { leaveDate: p.leaveDate, decision: p.decision, ...(rejectReason ? { rejectReason } : {}), ...outsideTurnPayload(tx, () => outsideDateRange([p.leaveDate])) },
    });

    // §4E finalization: only when NO pending dates remain (shared with the batch decideLeaveDates path).
    return finalizePerDateIfComplete(tx, ctx, req, p.deciderEmploymentId, p.decision === 'approved' ? [p.leaveDate] : []);
  } }));
}

/** §4E finalization tail, shared by the single-date decideLeaveDate and the batch decideLeaveDates. Re-reads
 *  every leave_request_date row: while any is still pending the request stays pending; once none are pending it
 *  finalizes exactly once — all-rejected ⇒ terminal rejection (no debit, per-date reasons captured);
 *  ≥1 approved ⇒ single ledger debit = sum(approved weighted days) + status='approved'. A MIXED outcome
 *  (≥1 approved AND ≥1 rejected) tags the approved event (mixed + perDateOutcome) so the employee's
 *  notification honestly reads "partially approved" and lists the approved/rejected dates + reason. */
async function finalizePerDateIfComplete(
  tx: Tx,
  ctx: SessionContext,
  req: DecidableLeave,
  deciderEmploymentId?: string,
  newlyApprovedDates: readonly string[] = [],
  /** 8c6b510b — Approve on Behalf only. The approver's own decision stays unlabelled, as it was. */
  acting?: LeaveActing,
): Promise<{ status: 'pending' | 'approved' | 'rejected' }> {
  const remaining = await tx
    .select()
    .from(leaveRequestDate)
    .where(eq(leaveRequestDate.leaveRequestId, req.id));
  const stillPending = remaining.filter((d) => d.status === 'pending');
  if (stillPending.length > 0) {
    // Approved child dates already relieve absence even while the parent awaits other decisions.
    // Each decision group keeps its own follow-up identity, so later decisions cannot overwrite a
    // payroll review and resolution recorded for an earlier group.
    if (newlyApprovedDates.length) await markPayrollAfterLeaveApprovalTx(tx, req.id, 'approval', {
      changedDates:newlyApprovedDates, sourceRevision:`dates:${[...newlyApprovedDates].sort().join(',')}`,
    });
    return { status: 'pending' as const };
  }

  const approved = remaining.filter((d) => d.status === 'approved');
  const rejected = remaining.filter((d) => d.status === 'rejected');
  // d2736b4c — a one-level request that names its approver carries one step; it closes with the request.
  await tx.update(leaveApprovalStep)
    .set({ status: approved.length ? 'approved' : 'rejected', decidedByEmploymentId: deciderEmploymentId ?? null, decidedAt: sql`now()`,
      ...(acting ? { actingMode: acting.mode, onBehalfOfEmploymentId: acting.onBehalfOfEmploymentId, decidedByUserId: acting.userId } : {}) })
    .where(and(eq(leaveApprovalStep.leaveRequestId, req.id), eq(leaveApprovalStep.status, 'pending')));
  if (approved.length === 0) {
    // All rejected → terminal rejection, no debit. Collect the per-date reasons for the audit trail.
    await finalizeLeaveRejection(tx, ctx, req, deciderEmploymentId, {
      rejectReason: rejected.map((d) => `${d.leaveDate}: ${d.rejectReason ?? ''}`).join('; '),
      perDate: rejected.map((d) => ({ date: d.leaveDate, rejectReason: d.rejectReason })),
    }, false, acting);
    return { status: 'rejected' as const };
  }
  // All-approved OR mixed (≥1 approved) → single ledger debit for sum(approved days) + status='approved'.
  // §4A makes balance/calendar/attendance/payroll count ONLY the approved dates regardless of top-level
  // status, so a mixed outcome uses 'approved' + per-date truth (no new "partially_approved" enum this round).
  const approvedDays = approved.reduce((s, d) => s + Number(d.days), 0);
  const mixed = rejected.length > 0;
  const perDateOutcome: PerDateOutcome | undefined = mixed
    ? {
        approved: approved.map((d) => d.leaveDate),
        rejected: rejected.map((d) => ({ date: d.leaveDate, reason: d.rejectReason })),
      }
    : undefined;
  await finalizeLeaveApproval(tx, ctx, req, deciderEmploymentId, approvedDays, mixed, perDateOutcome, newlyApprovedDates, false, acting);
  return { status: 'approved' as const };
}

/** ADR-0068 §4D (R17 600be8ac) — decide MANY requested dates of a per-date-approval request in ONE submit.
 *  The approver fills the decision table (one row per requested date, Approve/Reject + a reason for each
 *  rejected date) and submits once. Same guards as decideLeaveDate: pending request, assertCanDecide, each
 *  date exists & is pending, every rejected date carries a non-blank reason (all validated BEFORE the write so
 *  a bad batch persists nothing). Applies every row update, appends one leave-request.date.decided event PER
 *  date (uniform audit stream), then runs the shared finalization once. Single-step only (§4C). */
export async function decideLeaveDates(
  ctx: SessionContext,
  p: {
    leaveRequestId: string;
    /** Trusted server context; revalidated inside the locked decision transaction. */
    teamScope?: MyTeamQuery;
    decisions: { leaveDate: string; decision: 'approved' | 'rejected'; rejectReason?: string }[];
    deciderEmploymentId?: string;
    /** D5(b): the pending step the caller saw (null: no step rows, the per-date case). */
    expectedStepIndex?: number | null;
  },
  existingTx?: Tx,
) {
  // Normalize + validate reject reasons BEFORE opening the transaction — a blank reason on any rejected date
  // aborts the whole batch and persists nothing (no status flip, no ledger row, no event).
  const decisions = p.decisions.map((d) => ({
    leaveDate: d.leaveDate,
    decision: d.decision,
    rejectReason: d.rejectReason?.trim() || null,
  }));
  if (decisions.length === 0) throw new Error('no decisions provided');
  for (const d of decisions) {
    if (d.decision === 'rejected' && !d.rejectReason) throw new MissingRejectReasonError();
  }
  // Reject a batch that names the same date twice (ambiguous decision).
  if (new Set(decisions.map((d) => d.leaveDate)).size !== decisions.length) {
    throw new Error('duplicate leave date in batch');
  }
  return withLeaveTx(ctx, existingTx, (tx) => inLeaveDecisionTurnTx(tx, { task: 'leave.application', targetId: p.leaveRequestId, concealed: concealedFromOutsideApprover,
   lock: () => lockLeaveRequestDependenciesTx(tx, ctx, p.leaveRequestId), decide: async () => {
    const [req] = await tx.select().from(leaveRequest).where(eq(leaveRequest.id, p.leaveRequestId)).limit(1).for('update');
    if (!req) throw new Error('leave request not found (or not visible)');
    if(p.teamScope)ctx=await assertMyTeamSubjectTx(tx,ctx,p.teamScope,req.employmentId);
    if (p.expectedStepIndex !== undefined) {
      // Read only when asked, so the web path issues exactly the queries it always did.
      const steps = await tx
        .select({ stepIndex: leaveApprovalStep.stepIndex, status: leaveApprovalStep.status })
        .from(leaveApprovalStep)
        .where(eq(leaveApprovalStep.leaveRequestId, req.id));
      assertExpectedLeaveStep(req.status, steps, p.expectedStepIndex);
    }
    if (req.status !== 'pending') throw new Error(`leave request is already ${req.status}`);
    // Single-step authority (§4C): per-date rows only exist for one-level chains (assertCanDecidePerDateTx).
    await assertCanDecidePerDateTx(tx, ctx, req);

    return decideLeaveDatesEffectTx(tx, ctx, req, decisions, p.deciderEmploymentId);
  } }));
}

/** Write each date's decision with its event, then finish the application when no date waits any more. The caller locked the
 * application and proved who may decide it: the approver (decideLeaveDates) or HR for them (decideLeaveDatesOnBehalf). */
async function decideLeaveDatesEffectTx(
  tx: Tx, ctx: SessionContext, req: DecidableLeave,
  decisions: readonly { leaveDate: string; decision: 'approved' | 'rejected'; rejectReason: string | null }[],
  deciderEmploymentId?: string, acting?: LeaveActing,
) {
  for (const d of decisions) {
    const [row] = await tx
      .select()
      .from(leaveRequestDate)
      .where(and(eq(leaveRequestDate.leaveRequestId, req.id), eq(leaveRequestDate.leaveDate, d.leaveDate)))
      .limit(1);
    if (!row) throw new Error('leave date not found on this request');
    if (row.status !== 'pending') throw new Error(`leave date is already ${row.status}`);
    await tx
      .update(leaveRequestDate)
      .set({
        status: d.decision,
        rejectReason: d.decision === 'rejected' ? d.rejectReason : null,
        decidedByEmploymentId: deciderEmploymentId ?? null,
        decidedAt: sql`now()`,
      })
      .where(eq(leaveRequestDate.id, row.id));
    // Substrate: one event per date keeps the audit stream identical to the single-date path.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-request',
      aggregateId: req.id,
      eventType: 'leave-request.date.decided',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { leaveDate: d.leaveDate, decision: d.decision, ...(d.rejectReason ? { rejectReason: d.rejectReason } : {}), ...leaveActingPayload(acting), ...outsideTurnPayload(tx, () => outsideDateRange([d.leaveDate])) },
    });
  }
  return finalizePerDateIfComplete(tx, ctx, req, deciderEmploymentId, decisions.filter((d) => d.decision === 'approved').map((d) => d.leaveDate), acting);
}

// ═════════════════════ Partial Leave Cancellation (ADR-0065) ═════════════════════
// After a leave is approved, the employee can give back a SUBSET of the approved dates. The approval splits
// the approved span into contiguous sibling leave_request rows (the Emergency-Leave parent_group_id model),
// each with its own ledger debit, then flips the cancelled segment(s) to status='cancelled' and reverses
// their debit. Because every span consumer (payroll unpaidDaysByEmployment, attendance onLeave,
// plannedAbsences) filters status='approved', a cancelled segment disappears from balance/calendar/payroll
// for free — no read-layer span math. See ADR-0065.

/** A counted date paired with its leave-deduction weight — 1 for a calendar-counted date or Full working day,
 *  0.5/1.0 for a Half day per the company toggle. */
export type WeightedDate = { date: string; weight: number };

/** Pure date math (no DB) so the service and tests share one implementation. Given the request's full ordered
 *  list of counted dates (each optionally carrying its deduction WEIGHT — Feedback 31474452 4e) and the set of
 *  dates to cancel, partition the working dates into maximal contiguous runs such that every cancelled date
 *  sits in its own single-date segment. Returns the segments (each `{ from, to, days }`, days = the SUM of the
 *  run's weights — 1 per date when no weights are supplied, so callers passing a plain `string[]` see exactly
 *  today's behaviour) in date order, plus the indexes of the segments that are fully cancelled. Cancelling ALL
 *  working dates yields every segment cancelled — the "cancel-all == cancel request" case falls out with no
 *  special path.
 *
 *  Accepts either a plain `string[]` (back-compat — every date weighs 1) or `WeightedDate[]` (the caller
 *  supplies each date's real weight, e.g. from dayWeight/resolveSchedule). */
export function splitSpanForCancellation(
  allWorkingDates: string[] | WeightedDate[],
  cancelDates: string[],
): { segments: { from: string; to: string; days: number }[]; cancelledSegmentIndexes: number[] } {
  const weighted: WeightedDate[] = allWorkingDates.map((d) =>
    typeof d === 'string' ? { date: d, weight: 1 } : d,
  );
  const cancelSet = new Set(cancelDates);
  const ordered = [...weighted].sort((a, b) => a.date.localeCompare(b.date));
  const segments: { from: string; to: string; days: number }[] = [];
  const cancelledSegmentIndexes: number[] = [];
  let run: WeightedDate[] = [];
  let runCancelled: boolean | null = null;
  const flush = () => {
    if (run.length === 0) return;
    const idx = segments.length;
    const days = round2(run.reduce((s, r) => s + r.weight, 0));
    segments.push({ from: run[0].date, to: run[run.length - 1].date, days });
    if (runCancelled) cancelledSegmentIndexes.push(idx);
    run = [];
    runCancelled = null;
  };
  for (const wd of ordered) {
    const isCancelled = cancelSet.has(wd.date);
    // A cancelled date is always its own single-date segment; a surviving date extends the current surviving
    // run. So flush whenever the cancelled-ness flips OR the current date is cancelled (force a new segment).
    if (run.length > 0 && (isCancelled || runCancelled !== isCancelled)) flush();
    run.push(wd);
    runCancelled = isCancelled;
    if (isCancelled) flush(); // a cancelled date never merges with a following date
  }
  flush();
  return { segments, cancelledSegmentIndexes };
}

/** ADR-0065 §4 — the request's real WORKING dates in [start, end] (roster + holiday aware, the SAME frame the
 *  service splits/validates against). Exported so the read layer can surface the exact cancellable candidates
 *  to the UI instead of a Mon–Fri heuristic that disagrees with the service (offering a holiday it rejects or
 *  hiding a working Saturday). This is a read of already-tx-bound calendar data — no mutation surface. */
export async function workingDatesForSpan(
  tx: Tx,
  employmentId: string,
  start: string,
  end: string,
  // Day Type Inclusion (feedback ef6d7146): the leave type's re-inclusion vector. When ABSENT (undefined ⇒
  // every existing type / all-off config) this is byte-identical to before (roster + holiday-aware working
  // dates). When present the cancellable candidate set additionally admits the re-included day types, so the
  // cancellation gate + give-back stay in agreement with how the leave was originally deducted.
  inclusion?: DayTypeInclusion,
): Promise<string[]> {
  const hols = await resolveHolidaySet(tx, employmentId, start, end);
  const sched = await resolveSchedule(tx, employmentId);
  return eachDate(start, end).filter((d) => isDeductibleDay(d, sched, hols, inclusion));
}

/**
 * Batched sibling of workingDatesForSpan (item ee55f5fe — the Month View N+1 fix). Resolves the
 * employment's working-day roster ONCE and its holiday set ONCE over the UNION range (min start, max end)
 * of all spans, then computes each span's working dates in memory — 2 round-trip groups per DISTINCT
 * employment instead of 2 per LEAVE. Returned map is keyed `${start}|${end}`. The per-span result is
 * byte-identical to workingDatesForSpan(tx, employmentId, start, end) with no inclusion vector (holidays
 * inside a span are a subset of the union range's set), and the union range is the LEAVES' own spans —
 * never the visible calendar window — so a leave straddling the window edge is never clipped.
 * The counting-aware cancellation reads use countedDatesForSpans below with each request’s policy.
 */
export async function workingDatesForSpans(
  tx: Tx,
  employmentId: string,
  spans: { start: string; end: string }[],
): Promise<Map<string, string[]>> {
  return countedDatesForSpans(tx, employmentId, spans.map((span) => ({
    ...span,
    key: `${span.start}|${span.end}`,
    counting: 'working_days',
  })));
}

/** The leave type's counted dates, shared by cancellation validation and its actual UI reads. */
export async function countedDatesForSpan(
  tx: Tx,
  employmentId: string,
  start: string,
  end: string,
  counting: string | null | undefined,
  dayTypeInclusion?: unknown,
): Promise<string[]> {
  if (counting === 'calendar_days') return eachDate(start, end);
  return workingDatesForSpan(tx, employmentId, start, end, normalizeDayTypeInclusion(dayTypeInclusion));
}

/** Resolve once per employment while keeping each request's counting rule and inclusion vector.
 * The caller's stable key prevents equal spans of different types sharing a policy result. */
export async function countedDatesForSpans(
  tx: Tx,
  employmentId: string,
  spans: readonly { key: string; start: string; end: string; counting?: string | null; dayTypeInclusion?: unknown }[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const working = spans.filter((span) => span.counting !== 'calendar_days');
  let calendar: { holidays: Set<string>; schedule: LeaveResolvedSchedule } | undefined;
  if (working.length > 0) {
    const from = working.reduce((date, span) => span.start < date ? span.start : date, working[0].start);
    const to = working.reduce((date, span) => span.end > date ? span.end : date, working[0].end);
    calendar = {
      holidays: await resolveHolidaySet(tx, employmentId, from, to),
      schedule: await resolveSchedule(tx, employmentId),
    };
  }
  for (const span of spans) {
    let dates = eachDate(span.start, span.end);
    if (span.counting !== 'calendar_days') {
      if (!calendar) throw new Error('Working-day calendar was not resolved');
      const { schedule, holidays } = calendar;
      const inclusion = normalizeDayTypeInclusion(span.dayTypeInclusion);
      dates = dates.filter((date) => isDeductibleDay(date, schedule, holidays, inclusion));
    }
    out.set(span.key, dates);
  }
  return out;
}

/**
 * a8ccc5ab — the counted WEIGHT of each date of each span (Leave Management › Leave Taken). The sibling of
 * countedDatesForSpans above, read-only: the employment's schedule is resolved ONCE and its holidays ONCE over the
 * union of the working-counted spans, then every date is weighed by the SAME rule the leave was applied for under
 * (countedDayWeight: 1 per calendar date for a calendar-counted type; 0 / 0.5 / 1 by roster, holidays and the type's
 * day-type inclusion otherwise). Only dates that weigh more than 0 are returned, in date order. Nothing here decides a
 * deduction; the caller compares the sum with the application's recorded days before it relies on the split.
 * c3d7050f — each span carries the half-day-shift rule stamped on its application; the shared schedule is never changed.
 */
export async function countedDateWeightsForSpans(
  tx: Tx,
  employmentId: string,
  spans: readonly { key: string; start: string; end: string; counting?: string | null; dayTypeInclusion?: unknown;
    halfShiftFullDeduction: boolean | null }[],
): Promise<Map<string, { date: string; weight: number }[]>> {
  const out = new Map<string, { date: string; weight: number }[]>();
  const working = spans.filter((span) => span.counting !== 'calendar_days');
  let schedule: LeaveResolvedSchedule | undefined;
  let holidays = new Set<string>();
  if (working.length > 0) {
    const from = working.reduce((date, span) => (span.start < date ? span.start : date), working[0].start);
    const to = working.reduce((date, span) => (span.end > date ? span.end : date), working[0].end);
    holidays = await resolveHolidaySet(tx, employmentId, from, to);
    schedule = await resolveSchedule(tx, employmentId);
  }
  for (const span of spans) {
    const inclusion = normalizeDayTypeInclusion(span.dayTypeInclusion);
    const own = schedule && scheduleForRequest(schedule, span);
    out.set(span.key, eachDate(span.start, span.end)
      .map((date) => ({ date, weight: span.counting === 'calendar_days' ? 1 : countedDayWeight(date, span.counting, own!, holidays, inclusion) }))
      .filter((day) => day.weight > 0));
  }
  return out;
}

async function isCancellationSplitGroup(tx: Tx, parentGroupId: string, employmentId: string): Promise<boolean> {
  const [row] = await tx.select({id:leaveRequest.id}).from(leaveRequest)
    .where(and(eq(leaveRequest.parentGroupId,parentGroupId),eq(leaveRequest.employmentId,employmentId),cancellationSplitGroupSql)).limit(1);
  return !!row;
}

/** Resolve the person behind an employment (for the subject-only assertion). */
async function personIdForEmployment(tx: Tx, employmentId: string): Promise<string | null> {
  const [row] = await tx
    .select({ personId: employment.personId })
    .from(employment)
    .where(eq(employment.id, employmentId))
    .limit(1);
  return row?.personId ?? null;
}

/** Preserve the Leave error contract while Payroll resolves real cut-offs and private membership. */
async function lockPayrollForLeaveCancellationTx(tx: Tx, requestId: string, date: string, survivorStarts: readonly string[], changedDates?: readonly string[]) {
  try {
    return await lockPayrollForLeaveChangeTx(tx, {
      requestIds: [requestId], action: 'cancellation',
      survivorStarts: new Map([[requestId, survivorStarts]]),
      ...(changedDates ? { changedDates: new Map([[requestId, changedDates]]) } : {}),
    });
  } catch (error) {
    if (error instanceof LeavePayrollClosedError) throw new LeaveCancellationPeriodClosedError(date);
    throw error;
  }
}

/** The runs a WHOLE cancellation moves, locked before anything is written: adminCancelLeave and cancelOwnLeaveTx.
 *  An approved request always asks. A pending one asks only when some of its dates are already approved: those relieve
 *  absence at once (finalizePerDateIfComplete marks the run then), so taking them back must mark it too. A request with
 *  no approved date has never contributed leave to pay. */
async function lockPayrollForWholeCancellationTx(tx: Tx, req: { id: string; status: string; startDate: string }) {
  let date = req.startDate;
  if (req.status !== 'approved') {
    const [firstApproved] = await tx.select({ date: leaveRequestDate.leaveDate }).from(leaveRequestDate)
      .where(and(eq(leaveRequestDate.leaveRequestId, req.id), eq(leaveRequestDate.status, 'approved')))
      .orderBy(leaveRequestDate.leaveDate).limit(1);
    if (!firstApproved) return [];
    date = firstApproved.date; // the date a closed-payroll refusal names
  }
  return lockPayrollForLeaveCancellationTx(tx, req.id, date, []);
}

/** A request cancelled WHOLE takes its per-date rows (ADR-0068) with it: they, not the request's status, are what
 *  app.leave_calendar_presence and every on-leave check read. The same move applyLeaveCancellationApprovalTx makes for
 *  the dates it cancels: the status alone. Rejected and already cancelled dates stay as they are, and so does who
 *  decided each date and when. No row for a request that was never decided date by date. */
async function cancelRemainingLeaveDatesTx(tx: Tx, leaveRequestId: string): Promise<void> {
  await tx.update(leaveRequestDate).set({ status: 'cancelled' })
    .where(and(eq(leaveRequestDate.leaveRequestId, leaveRequestId), inArray(leaveRequestDate.status, ['pending', 'approved'])));
}

// ═════════════════════ Cancel Approved Leave — the leave type's own rule (r301, board 83511d3b) ═════════════════════
// Until r301 every leave type let an employee ask to cancel approved leave, with the same rule (dates strictly
// after today), always to the manager alone. Migration 0471 gives each type its own rule and gives a
// cancellation the ORIGINAL request's approval chain. Everything below is read through ONE resolver,
// cancelApprovedSettingOf, and ONE date predicate, cancelDateRefusal — the service gate and both screens that
// offer the "Cancel dates" button (/leave and the Team Leave Tracker) go through the same two, so a button is
// never offered for a date the service refuses, nor hidden for one it accepts.

/** One leave type's rule for an employee cancelling APPROVED leave of that type (migration 0471). */
export type CancelApprovedSetting = {
  /** May the employee ask at all. */
  allowed: boolean;
  /** Calendar days before EACH leave date the request must be made. 0 ⇒ strictly after today (the old rule). */
  noticeDays: number;
  /** Approved by the system straight away, instead of re-approved through the original request's chain. */
  autoApprove: boolean;
  /** Tell the current approver + HR admins (in-app) when a cancellation is requested. */
  notify: boolean;
};

/** Today's behaviour, as a setting: what every leave type read before 0471, and what Emergency Leave reads. */
export const CANCEL_APPROVED_UNCHANGED: CancelApprovedSetting = Object.freeze({
  allowed: true,
  noticeDays: 0,
  autoApprove: false,
  notify: false,
});

/** The leave_type columns cancelApprovedSettingOf reads, as a select map (plus the identity it needs). */
export const cancelApprovedTypeColumns = {
  code: leaveType.code,
  role: leaveType.role,
  name: leaveType.name,
  i18n: leaveType.i18n,
  employeeCancelApproved: leaveType.employeeCancelApproved,
  cancelNoticeDays: leaveType.cancelNoticeDays,
  cancelAutoApprove: leaveType.cancelAutoApprove,
  cancelNotify: leaveType.cancelNotify,
} as const;

/**
 * THE ONE READING of a leave type's Cancel Approved Leave card.
 *
 *  · Emergency Leave reads today's behaviour whatever its columns say. Its card is hidden (as backdating and
 *    advance notice are), because an EL submission is already split into Annual + Unpaid children, which the
 *    grouped-row gate refuses anyway; a stored value HR cannot see must not change what happens.
 *  · Replacement Leave is never approved automatically. Giving it back returns the credit to the register
 *    (restoreReplacementLeaveTx), and migration 0469's RLS refuses a register write made under the employee's
 *    own session — which is exactly the session an automatic approval runs in. updateLeaveType refuses the
 *    setting for the type; this is the second half of the same rule, for a type that became Replacement
 *    Leave after the setting was saved.
 *  · A missing type (never expected: the leave row has an FK to it) reads as NOT allowed — fail closed.
 */
export function cancelApprovedSettingOf(
  lt:
    | {
        role?: string | null;
        code?: string | null;
        employeeCancelApproved?: boolean | null;
        cancelNoticeDays?: number | null;
        cancelAutoApprove?: boolean | null;
        cancelNotify?: boolean | null;
      }
    | null
    | undefined,
): CancelApprovedSetting {
  if (lt == null) return { allowed: false, noticeDays: 0, autoApprove: false, notify: false };
  if (leaveTypeIs(lt, 'emergency')) return { ...CANCEL_APPROVED_UNCHANGED };
  const notice = Number(lt.cancelNoticeDays ?? 0);
  return {
    allowed: lt.employeeCancelApproved === true,
    noticeDays: Number.isInteger(notice) && notice > 0 ? notice : 0,
    autoApprove: lt.cancelAutoApprove === true && !leaveTypeIs(lt, 'replacement'),
    notify: lt.cancelNotify === true,
  };
}

/** Whole calendar days from `from` to `to` (both tenant-local yyyy-mm-dd; UTC midnight arithmetic, no DST). */
function calendarDaysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Why ONE leave date cannot be given back today, or null when it can. Counted PER DATE, so the later days of
 * a leave that has already started stay cancellable while each is far enough away.
 *   'started'   — the date is today or earlier (the rule that has always applied; tenant-local today).
 *   'too_close' — fewer than `noticeDays` calendar days from today to the date. 0 adds nothing to 'started'.
 */
export function cancelDateRefusal(date: string, today: string, noticeDays: number): 'started' | 'too_close' | null {
  if (date <= today) return 'started';
  if (noticeDays > 0 && calendarDaysFrom(today, date) < noticeDays) return 'too_close';
  return null;
}

/**
 * THE BUTTON PREDICATE, shared by /leave and the Team Leave Tracker (computed on the server in both).
 *
 * null ⇒ offer NO cancel affordance for this row: not approved full-day leave, an Emergency-Leave or per-date
 * child, a cancellation already pending, the type's switch off, or a leave with unpaid days (refused at
 * request time since r301). An array ⇒ offer it, with exactly the dates the service would accept on the
 * date rules; an EMPTY array keeps today's disabled "nothing left to cancel" button. The closed-payroll check
 * is a per-date database read and stays in the service, where it refuses with its own message.
 */
export function employeeCancellableDates(
  row: {
    status: string;
    durationType: string | null;
    parentGroupId: string | null;
    isCancellationSplit?: boolean | null;
    pendingCancellationId?: string | null;
    unpaidDays?: string | number | null;
  },
  workingDates: readonly string[],
  setting: CancelApprovedSetting,
  today: string,
): string[] | null {
  if (row.status !== 'approved' || row.durationType !== 'full_day') return null;
  if (row.parentGroupId != null && !row.isCancellationSplit) return null;
  if (row.pendingCancellationId) return null;
  if (!setting.allowed) return null;
  if (Number(row.unpaidDays ?? 0) > 0) return null;
  return workingDates.filter((d) => cancelDateRefusal(d, today, setting.noticeDays) === null);
}

/**
 * Employee-initiated request to cancel a SUBSET of an approved leave's dates. Runs every §2 gate + the §6
 * subject check + the §3 pending-overlap guard, then inserts a pending leave_cancellation_request and
 * appends `leave-cancellation.requested`. No ledger / leave_request change here — the give-back happens only
 * on approval (decideLeaveCancellation).
 *
 * r301 (board 83511d3b) — and now, the leave type's own rule:
 *   · the type must allow it (employee_cancel_approved); HR's adminCancelLeave never reads this switch;
 *   · each date must be at least cancel_notice_days away (cancelDateRefusal);
 *   · a leave with unpaid days is refused HERE, where the decision used to refuse it only after it had
 *     waited for an approver;
 *   · re-approval COPIES the original request's approval chain into leave_cancellation_step (a split
 *     survivor is traced back through leave-request.split to the request that holds the steps); no steps ⇒
 *     the single-level decision a cancellation always had;
 *   · automatic approval runs decideLeaveCancellation's approve body (applyLeaveCancellationApprovalTx)
 *     inside THIS transaction as a system decision — never through assertCanDecide, whose self-approval ban
 *     is about a person deciding their own request and stays exactly as it is.
 */
export async function requestLeaveCancellation(
  ctx: SessionContext,
  // R5 Build #2 (Fix B — MYT boundary): `today` is injectable (default MYT, mirroring requestLeave) so the
  // "hasn't started yet" per-date gate uses Malaysia time, not a UTC-skewed global clock near midnight.
  p: { leaveRequestId: string; cancelDates: string[]; reason?: string; today?: string },
  /** D5(a): a caller's transaction (the mobile command receipt). Omitted ⇒ its own, as before. */
  existingTx?: Tx,
) {
  const today = p.today ?? todayInKualaLumpur();
  return withLeaveTx(ctx, existingTx, async (tx) => {
    await lockLeaveRequestDependenciesTx(tx, ctx, p.leaveRequestId);
    // r301 hand-fix (verifier defect 1) — LOCK THE LEAVE ROW. Everything below reads this row and the pending
    // cancellations on it to decide what may be given back, and an automatic approval then splits it in this
    // same transaction. Unlocked, two requests at the same moment (two tabs, or a crafted POST) each saw the
    // leave as it was before the other: both approved, the same day came back twice and the approved rows
    // overlapped. Locked, the second waits, re-reads the row the first one split, and is refused. The order is
    // leave row, then cancellation row — the same as decideLeaveCancellation and adminCancelLeave.
    const [req] = await tx
      .select()
      .from(leaveRequest)
      .where(eq(leaveRequest.id, p.leaveRequestId))
      .limit(1)
      .for('update');
    if (!req) throw new Error('leave request not found (or not visible)');

    // §6(1): subject-only. RLS is symmetric (a manager can SEE a subordinate's leave) so the "employee-
    // initiated" rule is enforced here in code, not by RLS. Resolve the person behind the leave's employment
    // and require the caller is that person.
    const subjectPersonId = await personIdForEmployment(tx, req.employmentId);
    if (!ctx.personId || ctx.personId !== subjectPersonId) {
      throw new LeaveCancellationNotAllowedError('only the employee can cancel their own leave', 'not_yours');
    }

    // §2 gates against the request itself.
    if (req.status !== 'approved') throw new LeaveCancellationNotAllowedError('the leave is not approved', 'not_approved');
    if (req.durationType !== 'full_day') {
      throw new LeaveCancellationNotAllowedError('only full-day leave can be partially cancelled', 'not_full_day');
    }
    if (req.parentGroupId != null && !(await isCancellationSplitGroup(tx, req.parentGroupId, req.employmentId))) {
      // Blocks Emergency-Leave / per-date-approval child rows, but
      // ADMITS a surviving row of a prior CANCELLATION split so the employee can give back more days later
      // (R5 Build #2 — iterative cancellation; ADR-0065). A cancellation-split group is detected by a
      // 'cancelled' sibling AND absence of a recorded EL submission for this subject and group.
      throw new LeaveCancellationNotAllowedError('this leave cannot be partially cancelled', 'grouped');
    }
    const [lt] = await tx
      .select({
        // Day Type Inclusion (feedback ef6d7146): the type's re-inclusion vector — cancellation must offer + give
        // back exactly the day types the original deduction counted, or the ledger reversal/re-debit drifts.
        counting: leaveType.counting,
        dayTypeInclusion: leaveType.dayTypeInclusion,
        // 3fb1a611: `role` too — leaveTypeIs resolves the role first and only then falls back to the code.
        // r301: the Cancel Approved Leave card, name + translations for the refusal that names the type.
        ...cancelApprovedTypeColumns,
      })
      .from(leaveType)
      .where(eq(leaveType.id, req.leaveTypeId))
      .limit(1);
    // r301 — THE LEAVE TYPE'S OWN RULE, asked before anything about dates: an employee whose type does not
    // allow it is told so, rather than told that some date is wrong.
    const setting = cancelApprovedSettingOf(lt);
    const typeName = lt?.name ?? 'Leave';
    const typeI18n = (lt?.i18n ?? null) as Record<string, { name: string }> | null;
    if (!setting.allowed) {
      throw new LeaveCancellationNotAllowedError(
        `${typeName} does not allow employees to cancel approved leave`,
        'type_off',
        typeName,
        typeI18n,
      );
    }
    // r301 — Allow Unpaid Leave (a7fab30b): a part-unpaid request cannot go through the give-back SPLIT (see
    // applyLeaveCancellationApprovalTx for why). This refusal used to exist ONLY at decision time, so the
    // employee's request was accepted, waited for an approver, and was then refused under their approver's
    // button. Refused here as well now, where the employee can read why; the decision keeps its own copy for
    // a request that predates this check.
    if (Number(req.unpaidDays ?? 0) > 0) {
      throw new LeaveCancellationNotAllowedError('leave with unpaid days cannot be partially cancelled', 'unpaid_days');
    }
    // 3fb1a611 (r299) — THIS WAS A FLAT REFUSAL ("replacement (time-off-in-lieu) leave cannot be cancelled"),
    // and it was right while there was no inverse of consumeReplacementLeaveTx: giving the DAY back without the
    // CREDIT leaves a balance with no credit behind it. The inverse exists now, so the refusal narrows to the
    // one case that genuinely cannot be undone — a credit that has expired since the leave used it — and that
    // check needs the give-back amount, so it runs below once `requestedDays` is known.
    const isReplacement = leaveTypeIs(lt, 'replacement');
    const cancelIncl = normalizeDayTypeInclusion(lt?.dayTypeInclusion);

    // The request's counted dates (calendar days or roster/inclusion-aware days). Shared helper so
    // the read layer (UI candidate list) and this gate agree exactly (R5 Build #2 — Fix C, no Mon–Fri drift).
    let workingDates = await countedDatesForSpan(tx, req.employmentId, req.startDate, req.endDate, lt?.counting, cancelIncl);
    // ADR-0068 §6: a per-date-approval request is now a single parentGroupId=NULL row, so it reaches here.
    // Its interior REJECTED dates are NOT approved leave — exclude them from the cancellable set so an employee
    // can only give back a date that was actually approved (mirrors §4A's effectively-approved-dates rule).
    const dateRows = await tx
      .select({ leaveDate: leaveRequestDate.leaveDate, status: leaveRequestDate.status })
      .from(leaveRequestDate)
      .where(eq(leaveRequestDate.leaveRequestId, req.id));
    if (dateRows.length > 0) {
      const approvedSet = new Set(dateRows.filter((d) => d.status === 'approved').map((d) => d.leaveDate));
      workingDates = workingDates.filter((d) => approvedSet.has(d));
    }
    const workingSet = new Set(workingDates);
    // Per-date checks: each cancelDate must be a working date of this leave, strictly after `today` (MYT —
    // resolved at the top of this function, injectable for tests; R5 Build #2 Fix B), r301: at least the
    // type's notice period away, and outside a closed payroll month.
    const cancelDates = [...new Set(p.cancelDates.map((d) => d.trim()))].sort();
    if (cancelDates.length === 0) throw new LeaveCancellationDateInvalidError();
    for (const d of cancelDates) {
      if (!workingSet.has(d)) throw new LeaveCancellationDateInvalidError(d); // outside span or non-working day
      const refusal = cancelDateRefusal(d, today, setting.noticeDays);
      if (refusal === 'started') throw new LeaveCancellationTooLateError(d); // per-date future gate
      if (refusal === 'too_close') throw new LeaveCancellationTooCloseError(d, setting.noticeDays, typeName, typeI18n);
    }
    const previewSplit = splitSpanForCancellation(workingDates, cancelDates);
    await lockPayrollForLeaveCancellationTx(tx, req.id, req.startDate,
      previewSplit.segments.filter((_, i) => !previewSplit.cancelledSegmentIndexes.includes(i)).map(segment => segment.from), cancelDates);

    // §3: ONE pending cancellation per leave row. r301 hand-fix (verifier defect 4): this used to refuse only
    // an OVERLAPPING second request. A non-overlapping one was accepted, and whichever was approved first split
    // the row, so the other's dates were no longer on it: its approval then "succeeded" giving back 0 days and
    // told the employee the leave was cancelled. The screen already hides Cancel while one is pending; the
    // service now says the same. (A request that predates this is refused at decision — see
    // applyLeaveCancellationApprovalTx.)
    const [pending] = await tx
      .select({ id: leaveCancellationRequest.id })
      .from(leaveCancellationRequest)
      .where(
        and(
          eq(leaveCancellationRequest.leaveRequestId, req.id),
          eq(leaveCancellationRequest.status, 'pending'),
        ),
      )
      .limit(1);
    if (pending) {
      throw new LeaveCancellationNotAllowedError('a cancellation of this leave is already waiting for approval', 'already_pending');
    }

    // requestedDays = the WEIGHTED total of the counted cancel dates. Calendar dates each count as 1;
    // a working Half date contributes 0.5 (toggle OFF) or 1.0 (toggle ON),
    // so the manager's approval screen previews the real give-back amount decideLeaveCancellation will apply.
    // c3d7050f — the toggle is the rule stamped on this leave when it was charged.
    const hols = await resolveHolidaySet(tx, req.employmentId, req.startDate, req.endDate);
    const sched = scheduleForRequest(await resolveSchedule(tx, req.employmentId), req);
    // Day Type Inclusion (feedback ef6d7146): weigh each cancel date through the SAME vector the leave was
    // deducted under (cancelIncl above), so a re-included public-holiday/rest date previews its real weight.
    const requestedDays = round2(cancelDates.reduce((s, d) => s + countedDayWeight(d, lt?.counting, sched, hols, cancelIncl), 0));
    // 3fb1a611 — CAN THE CREDIT COME BACK? Asked when the employee asks, so the refusal names the expired
    // credit on their own screen instead of stranding a pending card under the manager's approval button.
    // Read-only: nothing is restored until decideLeaveCancellation runs (and it asks again).
    if (isReplacement) {
      try {
        await assertReplacementLeaveRestorableTx(tx, ctx, {
          employmentId: req.employmentId,
          requestId: req.id,
          need: requestedDays,
          asOf: today,
        });
      } catch (e) {
        if (e instanceof ReplacementLeaveRestoreBlockedError)
          throw new ReplacementCreditCancellationBlockedError(e.message, e.blocked);
        throw e;
      }
    }
    const [row] = await tx
      .insert(leaveCancellationRequest)
      .values({
        tenantId: ctx.tenantId,
        leaveRequestId: req.id,
        employmentId: req.employmentId,
        cancelDates,
        requestedDays: requestedDays.toFixed(2),
        reason: p.reason?.trim() || null,
        status: 'pending',
      })
      .returning({ id: leaveCancellationRequest.id });

    // r301 — SAME APPROVAL CHAIN. Copy the ORIGINAL request's steps onto the cancellation, in order, with the
    // same kind, the same named approver and the same alternates, all pending. The original's own rows cannot
    // be walked again (they are already decided), and a copy — like leave_approval_step itself — cannot be
    // changed under the cancellation by a later template edit. A survivor of an earlier partial cancellation
    // is a NEW row with no steps of its own: consumptionRootRequestIdTx follows its leave-request.split
    // lineage (splitFromRequestId, 3fb1a611) back to the request that was approved, which holds them.
    // An automatic approval copies nothing: there is nobody to walk.
    // bf9cab9e — the level and whether it asks everybody at once are copied too, so a cancellation asks as the leave did.
    type CopiedStep = Pick<ChainStepRow, 'stepIndex' | 'approverKind' | 'approverEmploymentId' | 'approverAlternates' | 'levelIndex' | 'openTogether'>;
    let copiedSteps: CopiedStep[] = [];
    if (!setting.autoApprove) {
      const root = await consumptionRootRequestIdTx(tx, ctx, req.id);
      copiedSteps = await tx
        .select({
          stepIndex: leaveApprovalStep.stepIndex,
          approverKind: leaveApprovalStep.approverKind,
          approverEmploymentId: leaveApprovalStep.approverEmploymentId,
          approverAlternates: leaveApprovalStep.approverAlternates,
          levelIndex: leaveApprovalStep.levelIndex,
          openTogether: leaveApprovalStep.openTogether,
        })
        .from(leaveApprovalStep)
        .where(eq(leaveApprovalStep.leaveRequestId, root))
        .orderBy(asc(leaveApprovalStep.stepIndex));
      if (copiedSteps.length > 0) {
        await tx.insert(leaveCancellationStep).values(
          copiedSteps.map((s) => ({
            tenantId: ctx.tenantId,
            cancellationRequestId: row.id,
            subjectEmploymentId: req.employmentId,
            stepIndex: s.stepIndex,
            approverKind: s.approverKind,
            approverEmploymentId: s.approverEmploymentId,
            // NULL, not [], exactly as generateApprovalSteps writes it (r293 phase 4).
            approverAlternates: s.approverAlternates ?? null,
            levelIndex: s.levelIndex,
            openTogether: s.openTogether,
          })),
        );
      }
    }

    // Who is asked first: one step, or (bf9cab9e) every step of a first level that asks everybody at once.
    const [firstStep, ...askedToo] = openLeaveSteps(copiedSteps.map((s) => ({ ...s, status: 'pending' })))
      .map((s) => ({ kind: s.approverKind, employmentId: s.approverEmploymentId, alternates: s.approverAlternates ?? null }));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-cancellation-request',
      aggregateId: row.id,
      eventType: 'leave-cancellation.requested',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: {
        leaveRequestId: req.id,
        cancelDates,
        requestedDays,
        // r301 — the display facts and the routing SNAPSHOT the notification reads (renderers are
        // payload-only, and dispatch can run later than this): whether HR asked to be told, whether it was
        // approved automatically, and who the first level is — never re-resolved from the chain afterwards.
        leaveTypeName: typeName,
        autoApproved: setting.autoApprove,
        notify: setting.notify,
        stepCount: copiedSteps.length,
        firstStep: firstStep ?? null,
        ...(askedToo.length ? { alsoAskedFirst: askedToo } : {}),
      },
    });

    if (setting.autoApprove) {
      // r301 — AUTO-APPROVE: the approve body decideLeaveCancellation runs, in this transaction, recorded as a
      // SYSTEM decision. The closed-payroll month was already refused per date above, in the same transaction.
      const approved = await applyLeaveCancellationApprovalTx(tx, ctx, {
        cr: { id: row.id, leaveRequestId: req.id, cancelDates },
        deciderEmploymentId: null,
        actor: { type: 'system' },
        autoApproved: true,
      });
      return { cancellationRequestId: row.id, requestedDays, status: 'approved' as const, restoredDays: approved.restoredDays };
    }
    return { cancellationRequestId: row.id, requestedDays, status: 'pending' as const };
  });
}

/**
 * Decision on a cancellation request.
 *
 * r301 (board 83511d3b) — the decision walks the cancellation's COPY of the original request's approval chain
 * (leave_cancellation_step), level by level (bf9cab9e: all at once where the level asked so), through decideCurrentChainStep: the same step-advance rule and the
 * same per-kind decider gate decideLeave uses, under the 'leave.cancellation' delegation scope. A rejection at
 * any level is terminal and leaves the leave exactly as it was (approved); an approval advances, and only the
 * last level applies the cancellation. No steps (a single-level chain) ⇒ today's single decision: the
 * subject's current administrative manager, an admin, or their delegate (assertCanDecide).
 *
 * Reject ⇒ flip to 'rejected', nothing else. Approve ⇒ applyLeaveCancellationApprovalTx.
 */
export async function decideLeaveCancellation(
  ctx: SessionContext,
  p: {
    cancellationRequestId: string;
    decision: 'approved' | 'rejected';
    deciderEmploymentId?: string;
    /** D5(b): the pending copied step the caller saw (null: a single-level chain). */
    expectedStepIndex?: number | null;
  },
  existingTx?: Tx,
) {
  return withLeaveTx(ctx, existingTx, (tx) => {
   let leaveRequestId!: string;
   return inLeaveDecisionTurnTx(tx, { task: 'leave.cancellation', targetId: p.cancellationRequestId, concealed: concealedFromOutsideApprover, lock: async () => {
    const nominated = await lockLeaveCancellationDependenciesTx(tx, ctx, p.cancellationRequestId);
    if (nominated === null) throw new Error('cancellation request not found (or not visible)');
    leaveRequestId = nominated;
   }, decide: async () => {
    const locked = await lockLeaveCancellationForDecisionTx(tx, leaveRequestId, p.cancellationRequestId);
    if (!locked) throw new Error('cancellation request not found (or not visible)');
    const { cr } = locked;
    if (p.expectedStepIndex !== undefined && cr.status !== 'pending') throw new LeaveStaleStepError();
    if (cr.status !== 'pending') throw new Error(`cancellation request is already ${cr.status}`);

    const steps = await tx
      .select()
      .from(leaveCancellationStep)
      .where(eq(leaveCancellationStep.cancellationRequestId, cr.id))
      .orderBy(asc(leaveCancellationStep.stepIndex));
    assertExpectedLeaveStep(cr.status, steps, p.expectedStepIndex);
    return decideLeaveCancellationEffectTx(tx, ctx, p, cr, steps);
   } });
  });
}

/** Every lock of a cancellation decision that comes before its rows; answers the leave it is about. Null: not visible.
 *  r301 hand-fix (verifier defect 1) — LOCKS, leave row first, then the cancellation: the order requestLeaveCancellation and
 *  adminCancelLeave take them in, so the three cannot deadlock. Two approvers pressing Approve at once used to both read
 *  'pending'; the second now waits and reads the first's outcome. */
async function lockLeaveCancellationDependenciesTx(tx: Tx, ctx: SessionContext, cancellationRequestId: string): Promise<string | null> {
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyReadConfigurationTx(tx, ctx.tenantId);
  const [nominated] = await tx
    .select({ leaveRequestId: leaveCancellationRequest.leaveRequestId })
    .from(leaveCancellationRequest)
    .where(eq(leaveCancellationRequest.id, cancellationRequestId))
    .limit(1);
  if (!nominated) return null;
  await lockLeaveRequestDependenciesTx(tx, ctx, nominated.leaveRequestId);
  return nominated.leaveRequestId;
}

/** The leave row, then the cancellation row, both locked. */
async function lockLeaveCancellationForDecisionTx(tx: Tx, leaveRequestId: string, cancellationRequestId: string) {
  const [leave] = await tx.select({ leaveTypeId: leaveRequest.leaveTypeId, submittedByUserId: leaveRequest.submittedByUserId })
    .from(leaveRequest).where(eq(leaveRequest.id, leaveRequestId)).for('update');
  const [cr] = await tx
    .select()
    .from(leaveCancellationRequest)
    .where(eq(leaveCancellationRequest.id, cancellationRequestId))
    .limit(1)
    .for('update');
  return cr && leave ? { cr, leave } : null;
}

/** The one effect owner of a cancellation decision, whose rows the caller locked in this same transaction. */
async function decideLeaveCancellationEffectTx(
  tx: Tx, ctx: SessionContext, p: { decision: 'approved' | 'rejected'; deciderEmploymentId?: string; expectedStepIndex?: number | null },
  cr: typeof leaveCancellationRequest.$inferSelect, steps: (typeof leaveCancellationStep.$inferSelect)[],
  /** 8c6b510b — Approve on Behalf: the acting record of a decision whose authority inLeaveOnBehalfTurn already proved. An
   *  ordinary decision, whose authority is asked here, keeps no such record. */
  onBehalf?: { acting: LeaveActing; steps: readonly (number | null)[] },
) {
    const acting = onBehalf?.acting;
    const stepOutcome = await decideCurrentChainStep(tx, ctx, {
      of: 'cancellation',
      requestId: cr.id,
      steps,
      subjectEmploymentId: cr.employmentId,
      label: 'leave cancellation',
      taskType: 'leave.cancellation',
      decision: p.decision,
      expectedStepIndex: p.expectedStepIndex,
      stepsOnBehalf: onBehalf?.steps,
      writeStepDecision: async (closed) => {
        await tx
          .update(leaveCancellationStep)
          .set({ status: p.decision, decidedByEmploymentId: p.deciderEmploymentId ?? null, decidedAt: sql`now()`,
            ...(acting ? { actingMode: acting.mode, onBehalfOfEmploymentId: acting.onBehalfOfEmploymentId, decidedByUserId: acting.userId } : {}) })
          .where(inArray(leaveCancellationStep.id, closed.map((step) => step.id)));
      },
    });
    // Single-level chain: self-approval ban + manager/admin authorization — service-layer (RLS is symmetric,
    // §6(2)). Exactly the gate every cancellation was decided under before r301.
    if (!stepOutcome && !onBehalf) {
      await assertCanDecide(tx, ctx, cr.employmentId, 'leave cancellation', scopeOf('leave.cancellation'));
    }

    if (p.decision === 'rejected') {
      await tx
        .update(leaveCancellationRequest)
        .set({ status: 'rejected', decidedByEmploymentId: p.deciderEmploymentId ?? null, decidedAt: sql`now()`, ...actingColumnsOfRequest(acting) })
        .where(eq(leaveCancellationRequest.id, cr.id));
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-cancellation-request',
        aggregateId: cr.id,
        eventType: 'leave-cancellation.rejected',
        actor: actorOf(ctx),
        subjectEmploymentId: cr.employmentId,
        payload: {
          leaveRequestId: cr.leaveRequestId,
          cancelDates: cr.cancelDates,
          // r301 — which level said no, and the type's name for the employee's notification.
          ...(stepOutcome ? { step: stepOutcome.current.stepIndex, ...closedStepsPayload(stepOutcome.closed), kind: stepOutcome.current.approverKind } : {}),
          leaveTypeName: await leaveTypeNameForRequest(tx, cr.leaveRequestId),
          ...leaveActingPayload(acting),
          ...outsideTurnPayload(tx, () => outsideDateRange(cr.cancelDates as string[])),
        },
      });
      return { status: 'rejected' as const };
    }

    if (stepOutcome?.outcome === 'advanced') {
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-cancellation-request',
        aggregateId: cr.id,
        eventType: 'leave-cancellation.step.approved',
        actor: actorOf(ctx),
        subjectEmploymentId: cr.employmentId,
        payload: {
          leaveRequestId: cr.leaveRequestId,
          step: stepOutcome.current.stepIndex,
          ...closedStepsPayload(stepOutcome.closed),
          kind: stepOutcome.current.approverKind,
          nextKind: stepOutcome.next.approverKind,
          ...leaveActingPayload(acting),
          ...outsideTurnPayload(tx, () => outsideDateRange(cr.cancelDates as string[])),
        },
      });
      return { status: 'pending' as const, advancedTo: stepOutcome.next.approverKind };
    }

    const approved = await applyLeaveCancellationApprovalTx(tx, ctx, {
      cr,
      deciderEmploymentId: p.deciderEmploymentId ?? null,
      actor: actorOf(ctx),
      acting,
    });
    // Spelled out rather than spread: a spread is not normalised into the union the other returns form, and
    // callers read `restoredDays` off the result without first narrowing on `status`.
    return {
      status: 'approved' as const,
      restoredDays: approved.restoredDays,
      remainingDays: approved.remainingDays,
      remainingDates: approved.remainingDates,
    };
}

/** r301 — the leave type's display name behind a leave request, for a decision event's notification. */
async function leaveTypeNameForRequest(tx: Tx, leaveRequestId: string): Promise<string | null> {
  const [row] = await tx
    .select({ name: leaveType.name })
    .from(leaveRequest)
    .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
    .where(eq(leaveRequest.id, leaveRequestId))
    .limit(1);
  return row?.name ?? null;
}

/**
 * THE APPROVE BODY of a cancellation — extracted from decideLeaveCancellation (r301) so an automatic approval
 * performs exactly it, not a second copy. Callers: decideLeaveCancellation once the last level approves (or
 * the single-level decision), and requestLeaveCancellation's auto-approve, as a `system` actor.
 *
 * In one transaction: split the approved span into contiguous sibling rows (each with its own debit), flip the
 * cancelled segment(s) to 'cancelled' and reverse their debit, give a Replacement Leave's credit back to the
 * register, mark the cancellation approved, and append events on BOTH aggregates — every one of them carrying
 * `p.actor`, so an automatic approval is recorded as the system's and a manual one as the approver's.
 */
async function applyLeaveCancellationApprovalTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    cr: { id: string; leaveRequestId: string; cancelDates: unknown };
    deciderEmploymentId: string | null;
    actor: Actor;
    /** r301 — set when the leave type approves cancellations automatically; stamped on the approved event. */
    autoApproved?: boolean;
    /** 8c6b510b — see decideLeaveCancellationEffectTx. */
    acting?: LeaveActing;
  },
): Promise<{ restoredDays: number; remainingDays: number; remainingDates: string[] }> {
  const { cr } = p;
  // r301 hand-fix (verifier defect 1): locked — both callers already hold it; taking it here keeps this body
  // safe for any future caller that does not.
  const [req] = await tx.select().from(leaveRequest).where(eq(leaveRequest.id, cr.leaveRequestId)).limit(1).for('update');
  if (!req) throw new Error('leave request not found');
  // Re-assert the request is still a cancellable approved row. A prior cancellation may have split it (giving
  // it a parentGroupId) — that survivor is STILL cancellable (R5 Build #2 — iterative cancellation), so admit
  // a cancellation-split group here as well; only genuine EL / per-date children stay blocked.
  if (
    req.status !== 'approved' ||
    (req.parentGroupId != null && !(await isCancellationSplitGroup(tx, req.parentGroupId, req.employmentId)))
  ) {
    throw new LeaveCancellationNotAllowedError('the leave is no longer in a cancellable state', 'no_longer_cancellable');
  }
  // Allow Unpaid Leave (a7fab30b): a part-unpaid request cannot go through the give-back SPLIT. This path
  // works by reversing the whole-span debit and re-debiting each surviving segment — which only balances
  // because sum(segment days) === req.days. On a part-unpaid request the original debit was smaller than
  // req.days, and there is no fact on the row saying WHICH dates were the unpaid ones, so any split would
  // restore days the employee was never charged for. Refused rather than silently mis-restored; whole-request
  // cancellation (which reverses the actual net ledger movement) still works and is the correct route.
  // r301: requestLeaveCancellation now refuses this at request time too; this copy stays for a request that
  // was already pending when that check shipped.
  if (Number(req.unpaidDays ?? 0) > 0) {
    throw new LeaveCancellationNotAllowedError('leave with unpaid days cannot be partially cancelled', 'unpaid_days');
  }

  const cancelDates = (cr.cancelDates as string[]) ?? [];
  // Recheck the request-time contract for older pending cancellations as well.
  if (req.durationType !== 'full_day' || req.hours != null || req.fromTime != null || req.toTime != null) {
    throw new LeaveCancellationNotAllowedError('only full-day leave can be partially cancelled', 'not_full_day');
  }
  const hols = await resolveHolidaySet(tx, req.employmentId, req.startDate, req.endDate);
  // Day Type Inclusion (feedback ef6d7146): resolve the type's re-inclusion vector so the give-back split
  // spans exactly the day types the original debit counted. Without this a re-included rest/PH date would be
  // absent from workingDates, so sum(segment days) < req.days and the whole-span reversal below would
  // over-restore. undefined ⇒ byte-identical legacy split.
  const [decLt] = await tx
    // 3fb1a611: role + code as well — the register give-back below is keyed on leaveTypeIs(decLt, 'replacement').
    // r301: name, for the employee's notification.
    .select({ counting: leaveType.counting, dayTypeInclusion: leaveType.dayTypeInclusion, role: leaveType.role, code: leaveType.code, name: leaveType.name })
    .from(leaveType)
    .where(eq(leaveType.id, req.leaveTypeId))
    .limit(1);
  const decIncl = normalizeDayTypeInclusion(decLt?.dayTypeInclusion);
  // Feedback 31474452 (4e): resolve the CURRENT schedule and thread each working date's real WEIGHT through the split,
  // so a cancelled Half date gives back 0.5 or 1.0 instead of always 1. c3d7050f — which of the two is the rule stamped
  // on the leave when it was charged, not the setting as it is now; a leave without a stamp reads the company setting.
  const sched = scheduleForRequest(await resolveSchedule(tx, req.employmentId), req);
  // r301 hand-fix (verifier defect 2) — A PER-DATE-APPROVED LEAVE SPLITS OVER ITS APPROVED DATES ONLY. This used
  // to split the whole span, so a date the approver REJECTED became part of a surviving row with no per-date
  // rows of its own — i.e. approved leave (approvedLeaveDates expands such a row's span) that /leave then
  // offered for cancellation, giving back a day that was never charged. requestLeaveCancellation and the /leave
  // read already offer only the approved dates; the split now agrees with them.
  const dateRows = await tx
    .select({ id: leaveRequestDate.id, leaveDate: leaveRequestDate.leaveDate, status: leaveRequestDate.status })
    .from(leaveRequestDate)
    .where(eq(leaveRequestDate.leaveRequestId, req.id));
  const approvedDateSet = dateRows.length > 0 ? new Set(dateRows.filter((d) => d.status === 'approved').map((d) => d.leaveDate)) : null;
  // b19e17cd — a half day on the first or last date weighs 0.5 (edgeAwareDayWeight), so cancelling it gives
  // back 0.5 and the segments still sum to what the row was charged.
  const workingDates = eachDate(req.startDate, req.endDate)
    .map((date) => ({ date, weight: edgeAwareDayWeight(date, req, decLt?.counting, sched, hols, decIncl) }))
    .filter((day) => day.weight > 0 && (!approvedDateSet || approvedDateSet.has(day.date)));
  // b19e17cd — a segment that still holds an edge date keeps that edge (as its own first or last date), so a leave
  // with both ends half splits into a 'first' piece and a 'last' piece; every other segment has none.
  const reqHalves = leaveHalfDayEdgeDays(req);
  const segmentEdge = (seg: { from: string; to: string }): LeaveHalfDayEdge | null => {
    const first = reqHalves.some((half) => half.edge === 'first' && half.date === seg.from);
    const last = reqHalves.some((half) => half.edge === 'last' && half.date === seg.to);
    return first && last ? 'both' : first ? 'first' : last ? 'last' : null;
  };
  // r301 hand-fix (verifier defect 4) — EVERY DATE ASKED FOR MUST STILL BE ON THIS ROW. A cancellation decided
  // after another one split the row (a second pending request from before the one-pending rule, or the row
  // changed some other way) used to be approved with 0 days given back and a notification saying the leave was
  // cancelled. Refused instead; the approver can reject it and the employee asks again on the leave as it is now.
  const cancellableNow = new Set(workingDates.map((w) => w.date));
  if (cancelDates.length === 0 || cancelDates.some((d) => !cancellableNow.has(d))) {
    throw new LeaveCancellationNotAllowedError('the leave is no longer in a cancellable state', 'no_longer_cancellable');
  }
  const { segments, cancelledSegmentIndexes } = splitSpanForCancellation(workingDates, cancelDates);
  // Both the original start and surviving starts can move the kernel's unpaid-day attribution.
  // Payroll checks them under its own authority; a manager never needs payslip visibility.
  const payrollHits = await lockPayrollForLeaveCancellationTx(tx, req.id, req.startDate,
    segments.filter((_, i) => !cancelledSegmentIndexes.includes(i)).map(segment => segment.from), cancelDates);

  // Split-and-cancel. We REUSE the original row id for the first segment (preserving attachments / FKs) and
  // create new sibling rows for the rest, all sharing a fresh parent_group_id. The original carried ONE
  // debit over the whole span (finalizeLeaveApproval), so we first reverse that whole-span debit, then give
  // each segment its own debit — net zero for survivors, net +1×cancelled-days restored for cancelled ones.
  // Keep PostgreSQL's full timestamp precision. The Date-valued request projection truncates
  // microseconds; serializing it into a sibling silently changes recorded submission/consent facts.
  const [originalTimestamps] = await tx.select({
    createdAt: sql<string>`${leaveRequest.createdAt}::text`,
    decidedAt: sql<string | null>`${leaveRequest.decidedAt}::text`,
    unpaidConsentAt: sql<string | null>`${leaveRequest.unpaidConsentAt}::text`,
  }).from(leaveRequest).where(eq(leaveRequest.id, req.id)).limit(1);
  if (!originalTimestamps) throw new Error('leave request not found');

  const parentGroupId = randomUUID();
  // Balance Deduction Source (cdf9ca48): the reversal and the per-segment re-debits below must land on the
  // SAME ledger finalizeLeaveApproval debited, or a give-back would credit a balance that was never charged
  // and leave the borrowed one permanently short. Resolved once for the whole split.
  const cancelBalanceTypeId = await resolveBalanceSourceTypeId(tx, req.leaveTypeId);
  // 1) Reverse what this row was ACTUALLY charged (inverse of finalizeLeaveApproval's single debit, or of a
  //    previous split's re-debit). r301 hand-fix (verifier defect 2): this reversed `req.days`, which on a
  //    per-date-approved leave still counts the rejected dates the debit never included — 5 reversed against a
  //    4-day debit, balanced only while the rejected day sat inside a survivor. The net ledger sum sourced to the
  //    row is what adminCancelLeave reverses for the same reason; for every other leave it equals -req.days.
  const [netRow] = await tx
    .select({ net: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
    .from(leaveLedger)
    .where(eq(leaveLedger.sourceRequestId, req.id));
  const chargedDays = round2(-Number(netRow?.net ?? 0));
  /**
   * 3f15ffdb (r362) — DID THIS ROW EVER COST A BALANCE DAY? The whole re-debit dance below assumed it
   * always did, and the assumption is now false.
   *
   * THE SHAPE THAT BROKE IT, verified: an IMPORTED HISTORICAL RECORD (Leave History Data Import,
   * migration 0490). It is an approved `leave_request` carrying NO ledger debit, by design — the
   * migrated opening balance already has those days removed, so debiting again would deduct them
   * twice. A migration legitimately carries an approved FUTURE leave (someone booked next month's
   * holiday in the system being replaced), which is what puts such a row inside the notice window and
   * makes this path reachable by an ordinary employee (`requestLeaveCancellation` auto-approves on a
   * type with `employee_cancel_approved`).
   *
   * WHAT WENT WRONG. The whole-span reversal above is guarded on `chargedDays > 0` and so correctly
   * wrote nothing. The per-segment loop below then inserted a BRAND-NEW debit for each SURVIVING
   * segment — so giving one day back out of five took four days off a balance that had never been
   * charged for this leave at all. The loop's own comment claims "survivors unchanged", and that
   * claim holds only under the premise that a whole-span debit existed to be reversed.
   *
   * THE FIX IS THE PREMISE, NOT THE SYMPTOM: re-debit a survivor only when the row was charged in the
   * first place, and report as restored only what actually came back. Both halves move together
   * (nothing reversed ⇒ nothing re-debited ⇒ nothing restored), which is what keeps the ledger sum
   * over the split equal to the sum before it — for this shape and for any other that reaches here
   * with no sourced debit. `finalizeLeaveApproval` writes `-(approvedDays - unpaidDays)`, so a
   * request whose covered portion rounds to zero is written as a `-0.00` row and sums to zero here
   * too; that arithmetic is stated rather than claimed to be reachable today, and the guard covers it
   * either way because it tests the ledger rather than guessing at the reason.
   */
  const wasCharged = chargedDays > 0;
  if (chargedDays > 0) {
    await tx.insert(leaveLedger).values({
      tenantId: ctx.tenantId,
      employmentId: req.employmentId,
      leaveTypeId: cancelBalanceTypeId,
      entryType: 'debit',
      days: chargedDays.toFixed(2), // positive = reversal of the original negative debit
      sourceRequestId: req.id,
      effectiveOn: req.startDate, // same cycle/carry window as the original debit (window-consistent, §1 caveat)
    });
  }

  const cancelledRowIds: string[] = [];
  const remainingDates: string[] = [];
  // R5 Build #2: surviving NEW sibling rows (i>0, approved). The attachment(s) live on the reused segment[0]
  // row only; when segment[0] is itself cancelled (the employee gave back the FIRST date), a survivor that is
  // NOT segment[0] would show no MC. So we copy the original attachment(s) onto these survivors after the loop.
  const survivingNewRowIds: string[] = [];
  let restoredDays = 0;
  let remainingDays = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isCancelled = cancelledSegmentIndexes.includes(i);
    const segDays = seg.days;
    let rowId: string;
    if (i === 0) {
      // Reuse the original row for the first segment (preserve its attachments / approval-step FKs).
      rowId = req.id;
      await tx
        .update(leaveRequest)
        .set({
          startDate: seg.from,
          endDate: seg.to,
          days: segDays.toFixed(2),
          halfDayEdge: segmentEdge(seg),
          parentGroupId,
          status: isCancelled ? 'cancelled' : 'approved',
        })
        .where(eq(leaveRequest.id, req.id));
    } else {
      const [created] = await tx
        .insert(leaveRequest)
        .values({
          tenantId: ctx.tenantId,
          employmentId: req.employmentId,
          leaveTypeId: req.leaveTypeId,
          startDate: seg.from,
          endDate: seg.to,
          days: segDays.toFixed(2),
          durationType: 'full_day',
          halfDayEdge: segmentEdge(seg),
          // c3d7050f — every part keeps the rule the leave was charged under (the first part is the row itself).
          halfShiftFullDeduction: req.halfShiftFullDeduction,
          status: isCancelled ? 'cancelled' : 'approved',
          reason: req.reason,
          employeeRemark: req.employeeRemark,
          unpaidConsentAt: originalTimestamps.unpaidConsentAt === null ? null : sql`${originalTimestamps.unpaidConsentAt}::timestamptz`,
          unpaidConsentBy: req.unpaidConsentBy,
          survivingChildren: req.survivingChildren,
          confinementDate: req.confinementDate,
          allowanceEligible: req.allowanceEligible,
          // 2e1666ba Part 3 — a kept segment still belongs to the event, so the quota keeps counting it.
          eventDate: req.eventDate,
          unpaidDays: req.unpaidDays,
          entitlementYear: req.entitlementYear,
          submittedOn: req.submittedOn,
          importedHistory: req.importedHistory,
          createdAt: sql`${originalTimestamps.createdAt}::timestamptz`,
          // externalReference identifies ONE original application and is tenant-unique.
          // Siblings resolve its provenance through leave-request.split, never a copy.
          parentGroupId,
          decidedByEmploymentId: req.decidedByEmploymentId,
          decidedAt: originalTimestamps.decidedAt === null ? null : sql`${originalTimestamps.decidedAt}::timestamptz`,
          // d2736b4c — a segment keeps the CC people of the request it was cut from.
          approvalCc: req.approvalCc,
        })
        .returning({ id: leaveRequest.id });
      rowId = created.id;
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-request',
        aggregateId: rowId,
        eventType: 'leave-request.split',
        actor: p.actor,
        subjectEmploymentId: req.employmentId,
        // 3fb1a611: `splitFromRequestId` — the row this segment was cut from. A Replacement Leave's credit
        // consumption is recorded against the request that was APPROVED; a later cancellation of this new
        // segment follows this link back to it (core/toil.ts consumptionRootRequestIdTx). Additive.
        // r301: the same link is how a later cancellation of this segment finds the approval chain to copy.
        payload: { parentGroupId, from: seg.from, to: seg.to, days: segDays, splitFromRequestId: req.id },
      });
    }

    // r301 hand-fix (verifier defect 2) — THE PER-DATE ROWS MOVE WITH THEIR DATES. Each date's approval record
    // (approved, and any rejected date inside this segment's span) now belongs to the segment row that holds the
    // date, and a cancelled segment's dates read 'cancelled'. Left on the original row, its dates outside the
    // new span kept counting as that row's approved leave (approvedLeaveDates, unpaid-leave payroll) beside the
    // survivor that now also carries them, and a survivor without rows read its whole span as approved.
    if (dateRows.length > 0) {
      const inSegment = dateRows.filter((d) => d.leaveDate >= seg.from && d.leaveDate <= seg.to).map((d) => d.id);
      if (inSegment.length > 0) {
        await tx
          .update(leaveRequestDate)
          .set({ leaveRequestId: rowId })
          .where(inArray(leaveRequestDate.id, inSegment));
        if (isCancelled) {
          await tx
            .update(leaveRequestDate)
            .set({ status: 'cancelled' })
            .where(and(inArray(leaveRequestDate.id, inSegment), eq(leaveRequestDate.status, 'approved')));
        }
      }
    }

    // Each segment gets its OWN debit sourced to its own row (mirrors the EL per-row sourcing). A cancelled
    // segment is NOT debited (its days were restored by the whole-span reversal above), so the net effect is
    // exactly: balance up + taken down by the cancelled days, survivors unchanged.
    //
    // 3f15ffdb (r362) — …AND ONLY WHEN THE ROW WAS CHARGED. `wasCharged` is false for an unpaid type and
    // for an imported historical record, and on those the whole-span reversal above wrote nothing; a
    // survivor debit here would then be a deduction with no matching credit anywhere. See `wasCharged`.
    if (!isCancelled) {
      if (wasCharged) {
        await tx.insert(leaveLedger).values({
          tenantId: ctx.tenantId,
          employmentId: req.employmentId,
          leaveTypeId: cancelBalanceTypeId,
          entryType: 'debit',
          days: (-segDays).toFixed(2),
          sourceRequestId: rowId,
          effectiveOn: seg.from,
        });
      }
      remainingDates.push(...workingDates.filter((day) => day.date >= seg.from && day.date <= seg.to).map((day) => day.date));
      remainingDays += segDays;
      if (i > 0) survivingNewRowIds.push(rowId); // a survivor that is NOT the reused segment[0] row
    } else {
      cancelledRowIds.push(rowId);
      // 3f15ffdb (r362) — what came BACK, not what was given up. On an uncharged row the ledger did not
      // move, so reporting days restored (to the caller, to the cancellation event, and to the
      // Replacement-Leave credit restore keyed off this figure) would claim a balance movement that did
      // not happen. The two must agree, so this follows the same premise as the debit above.
      const segRestored = wasCharged ? segDays : 0;
      restoredDays += segRestored;
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-request',
        aggregateId: rowId,
        eventType: 'leave-request.cancelled',
        actor: p.actor,
        subjectEmploymentId: req.employmentId,
        payload: { cancelDate: seg.from, restoredDays: segRestored, parentGroupId },
      });
    }
  }

  // R5 Build #2: copy the original request's attachment(s) onto surviving NEW sibling rows so the MC stays
  // visible on whichever survivor the employee holds — including when they gave back the FIRST date (segment[0]
  // is reused for that cancelled date, so its survivors are all new rows). The attachment rows live on req.id;
  // duplicating the (small) MC bytes onto each survivor keeps getLeaveAttachment(survivorId) truthful without a
  // schema change. Only runs when there IS at least one attachment AND at least one new-row survivor.
  if (survivingNewRowIds.length > 0) {
    const atts = await tx
      .select({
        content: leaveRequestAttachment.content,
        fileName: leaveRequestAttachment.fileName,
        mimeType: leaveRequestAttachment.mimeType,
        sizeBytes: leaveRequestAttachment.sizeBytes,
        uploadedByUserId: leaveRequestAttachment.uploadedByUserId,
      })
      .from(leaveRequestAttachment)
      .where(eq(leaveRequestAttachment.leaveRequestId, req.id));
    if (atts.length > 0) {
      await tx.insert(leaveRequestAttachment).values(
        survivingNewRowIds.flatMap((survivorId) =>
          atts.map((a) => ({
            tenantId: ctx.tenantId,
            leaveRequestId: survivorId,
            employmentId: req.employmentId,
            content: a.content as Buffer,
            fileName: a.fileName,
            mimeType: a.mimeType,
            sizeBytes: a.sizeBytes,
            uploadedByUserId: a.uploadedByUserId,
          })),
        ),
      );
    }
  }

  // 3fb1a611 (r299) — GIVE THE CREDIT BACK TO THE REGISTER, not only the day to the ledger. The reversal and
  // re-debits above restore `restoredDays` to leave_ledger (the balance authority); for Replacement Leave that
  // balance is backed credit by credit in toil_accrual, and a ledger-only restore is exactly the ghost credit
  // the old flat refusal existed to prevent. Reverse FIFO; refuses (rolling this whole approval back, so the
  // leave stays approved) when a credit has expired since it was used, naming it.
  // 2e1666ba Part 3 — the days given back to the ledger take the approval's event-quota credit with them.
  await releaseEventQuotaCreditTx(tx, ctx, req, restoredDays);
  if (leaveTypeIs(decLt, 'replacement') && restoredDays > 0) {
    try {
      await restoreReplacementLeaveTx(tx, ctx, {
        employmentId: req.employmentId,
        requestId: req.id,
        need: round2(restoredDays),
        effectiveOn: req.startDate,
        asOf: todayInKualaLumpur(),
      });
    } catch (e) {
      if (e instanceof ReplacementLeaveRestoreBlockedError)
        throw new ReplacementCreditCancellationBlockedError(e.message, e.blocked);
      throw e;
    }
  }

  // Marriage Leave (72fca31d rule 4) — an APPROVED give-back of the leave puts the marital status back,
  // under exactly the same two refusals migration 0485's writer enforces: the persisted pointer must name
  // THIS application (so a value a human set by hand is never touched) and no row of it may still be
  // approved (so a PARTIAL give-back — one day of three — changes nothing). Last, after every segment row
  // has its final status, because that second test reads those rows.
  await revertMarriageLeaveMaritalStatusTx(tx, ctx, {
    lt: decLt,
    requestId: req.id,
    employmentId: req.employmentId,
    actorEmploymentId: p.deciderEmploymentId ?? null,
  });

  await tx
    .update(leaveCancellationRequest)
    .set({ status: 'approved', decidedByEmploymentId: p.deciderEmploymentId, decidedAt: sql`now()`, ...actingColumnsOfRequest(p.acting) })
    .where(eq(leaveCancellationRequest.id, cr.id));
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'leave-cancellation-request',
    aggregateId: cr.id,
    eventType: 'leave-cancellation.approved',
    actor: p.actor,
    subjectEmploymentId: req.employmentId,
    payload: {
      leaveRequestId: req.id,
      parentGroupId,
      cancelledRowIds,
      restoredDays,
      remainingDays,
      remainingDates,
      // r301 — the display facts the employee's notification reads (renderers are payload-only).
      cancelDates,
      leaveTypeName: decLt?.name ?? null,
      // r301 — an automatic approval says so, with the system as the actor above, in the audit trail itself.
      ...(p.autoApproved ? { autoApproved: true, reason: 'auto-approved by leave type setting' } : {}),
      ...leaveActingPayload(p.acting),
      ...outsideTurnPayload(tx, () => outsideDateRange(cancelDates)),
    },
  });
  await applyLeavePayrollEffectsTx(tx, payrollHits, 'cancellation');
  return { restoredDays, remainingDays, remainingDates };
}

/**
 * HR-initiated cancellation of an employee's WHOLE leave request, on their behalf (feedback 22e68ff0).
 *
 * Unlike the employee-driven partial give-back (requestLeaveCancellation → decideLeaveCancellation), this is
 * an immediate, no-approval-workflow HR power: an HR admin cancels a PENDING or APPROVED leave for another
 * employee for operational/payroll/audit reasons. It flips the request to 'cancelled', restores the entitlement
 * balance (by reversing the net ledger debit), supersedes any open give-back on the same leave, and appends a
 * distinct `leave-request.admin-cancelled` event carrying the REAL HR actor (the audit must show HR did it,
 * not the employee) plus the display fields the employee notification needs.
 *
 * Deliberately NOT `assertCanDecide` (which admits managers) — immediate on-behalf cancellation is HR-only.
 * A manager keeps the existing decide paths. The company is asked, not inferred from RLS: a manager, or a stand-in, who
 * is HR Admin of ANOTHER company does see this row, and a stand-in who cancelled it left the days uncredited because the
 * ledger is hidden from them.
 */
export async function adminCancelLeave(
  ctx: SessionContext,
  p: { leaveRequestId: string; reason?: string; cancelledByEmploymentId?: string },
  existingTx?: Tx,
): Promise<{ previousStatus: 'pending' | 'approved'; restoredDays: number }> {
  return withLeaveTx(ctx, existingTx, async (tx) => {
    // HR-only. isAdmin() = hr_admin OR super_admin; a manager (or any other role) is refused here.
    if (!isAdmin(ctx)) {
      throw new LeaveCancellationNotAllowedError('only an HR administrator can cancel leave on behalf of an employee', 'admin_only');
    }
    await lockLeaveRequestDependenciesTx(tx, ctx, p.leaveRequestId);

    // r301 hand-fix — locked, in the same order as the employee's cancellation paths (leave row, then any
    // cancellation on it), so an HR cancellation and an employee's automatic one cannot both act on a stale row.
    const [req] = await tx.select().from(leaveRequest).where(eq(leaveRequest.id, p.leaveRequestId)).limit(1).for('update');
    if (!req) throw new Error('leave request not found (or not visible)');
    const { admin: administers, superAdmin: isSuper } = await adminStandingTx(tx, ctx, req.employmentId);
    if (!administers) {
      throw new LeaveCancellationNotAllowedError("only an HR administrator of the employee's company can cancel leave on behalf of an employee", 'admin_only');
    }

    // Self-ban: an HR admin's own leave goes through the normal employee flow, not this on-behalf power
    // (mirrors assertCanDecide's self-approval ban). super_admin keeps the sole-admin escape hatch.
    if (!isSuper) {
      const subjectPersonId = await personIdForEmployment(tx, req.employmentId);
      if (ctx.personId && ctx.personId === subjectPersonId) {
        throw new LeaveCancellationNotAllowedError('an HR administrator cannot cancel their own leave here', 'admin_own_leave');
      }
    }

    // Status gate: only pending | approved are cancellable. Already-cancelled / rejected → refuse, naming the
    // current status (localizeLeaveError maps the typed error to the localized cancellationNotAllowed message).
    if (req.status !== 'pending' && req.status !== 'approved') {
      throw new LeaveCancellationNotAllowedError(`the leave is already ${req.status}`, 'already_final');
    }
    const previousStatus = req.status as 'pending' | 'approved';

    const [lt] = await tx
      // 3fb1a611: `role` too — leaveTypeIs resolves the role first (production's replacement type is coded `RL`).
      .select({ code: leaveType.code, name: leaveType.name, role: leaveType.role })
      .from(leaveType)
      .where(eq(leaveType.id, req.leaveTypeId))
      .limit(1);

    // 3fb1a611 (r299) — THIS USED TO REFUSE an APPROVED Replacement Leave outright: it had consumed the register
    // at approval and there was no inverse of consumeReplacementLeaveTx. The inverse exists now and runs below,
    // after the net ledger reversal, against the same `restoredDays` — so the two halves cannot disagree about
    // how much came back. A PENDING one never consumed anything (restoredDays 0 ⇒ nothing to give back).
    const isReplacement = leaveTypeIs(lt, 'replacement');

    const payrollHits = await lockPayrollForWholeCancellationTx(tx, req);

    // ── Effect ──────────────────────────────────────────────────────────────────────────────────────────
    // 1) Restore the balance by reversing the NET ledger debit sourced to this request. Net-sum (not req.days)
    //    is robust to per-date partial approvals, survivors of a prior cancellation split (whose rows net to
    //    the survivor's current debit), half-day/hourly fractions, and unpaid types that never debited (net 0
    //    ⇒ nothing to reverse). Pending leave has no debit ⇒ net 0 ⇒ restoredDays 0.
    const [netRow] = await tx
      .select({ net: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
      .from(leaveLedger)
      .where(eq(leaveLedger.sourceRequestId, req.id));
    const net = Number(netRow?.net ?? 0);
    let restoredDays = 0;
    if (net < 0) {
      restoredDays = round2(-net);
      await tx.insert(leaveLedger).values({
        tenantId: ctx.tenantId,
        employmentId: req.employmentId,
        // Balance Deduction Source (cdf9ca48): give the days back to the ledger they came out of. The net
        // above already covers the unpaid split correctly — it reverses what was actually debited.
        leaveTypeId: await resolveBalanceSourceTypeId(tx, req.leaveTypeId),
        entryType: 'debit',
        days: restoredDays.toFixed(2), // positive = reversal of the original negative debit
        sourceRequestId: req.id,
        effectiveOn: req.startDate, // same cycle/carry window as the original debit
      });
    }
    // 2e1666ba Part 3 — and the approval's event-quota credit goes with the days (no-op for any other leave).
    await releaseEventQuotaCreditTx(tx, ctx, req, restoredDays);

    // 1b) 3fb1a611 — …and give the CREDIT back to the register, for Replacement Leave. Refuses, naming the credit
    //     and its expiry date, where a credit expired since the leave used it; the refusal rolls this whole
    //     transaction back, so the leave stays approved rather than half-cancelled.
    if (isReplacement && restoredDays > 0) {
      try {
        await restoreReplacementLeaveTx(tx, ctx, {
          employmentId: req.employmentId,
          requestId: req.id,
          need: restoredDays,
          effectiveOn: req.startDate,
          asOf: todayInKualaLumpur(),
        });
      } catch (e) {
        if (e instanceof ReplacementLeaveRestoreBlockedError)
          throw new ReplacementCreditCancellationBlockedError(e.message, e.blocked);
        throw e;
      }
    }

    // 2) Flip the request, and its remaining dates, to cancelled. decidedByEmploymentId/decidedAt are left untouched
    //    (they record the ORIGINAL approval decision; the cancellation's who/when lives in the event below).
    await tx.update(leaveRequest).set({ status: 'cancelled' }).where(eq(leaveRequest.id, req.id));
    await cancelRemainingLeaveDatesTx(tx, req.id);

    // 2b) Marriage Leave (72fca31d rule 4) — HR revoking an approved Marriage Leave puts the marital
    //     status back to 'single', but ONLY when migration 0485's persisted pointer says this very
    //     application is what set it. A value a human typed carries no pointer and is left alone; so is
    //     one whose application is only partly cancelled. After the status flip, so the writer's "is any
    //     of it still approved" test reads the rows as they now are. A pending leave never set anything,
    //     so this is a no-op for previousStatus==='pending'.
    await revertMarriageLeaveMaritalStatusTx(tx, ctx, {
      lt,
      requestId: req.id,
      employmentId: req.employmentId,
      actorEmploymentId: p.cancelledByEmploymentId ?? null,
    });

    // 3) Supersede any open employee give-back on this leave, so no dangling pending card sits in /approvals
    //    (decideLeaveCancellation would then error on it). The column CHECK is pending|approved|rejected, so a
    //    superseded row becomes 'rejected' with HR as decider, plus a per-row rejected event.
    const openGiveBacks = await tx
      .select({ id: leaveCancellationRequest.id })
      .from(leaveCancellationRequest)
      .where(
        and(
          eq(leaveCancellationRequest.leaveRequestId, req.id),
          eq(leaveCancellationRequest.status, 'pending'),
        ),
      );
    if (openGiveBacks.length > 0) {
      await tx
        .update(leaveCancellationRequest)
        .set({ status: 'rejected', decidedByEmploymentId: p.cancelledByEmploymentId ?? null, decidedAt: sql`now()` })
        .where(
          and(
            eq(leaveCancellationRequest.leaveRequestId, req.id),
            eq(leaveCancellationRequest.status, 'pending'),
          ),
        );
      for (const gb of openGiveBacks) {
        await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'leave-cancellation-request',
          aggregateId: gb.id,
          eventType: 'leave-cancellation.rejected',
          actor: actorOf(ctx),
          subjectEmploymentId: req.employmentId,
          payload: { leaveRequestId: req.id, supersededByAdminCancellation: true },
        });
      }
    }

    // 4) Substrate discipline — the audit trail for this HR action. A DISTINCT event type (not the split
    //    machinery's leave-request.cancelled) so the notification registry keys the employee notice without
    //    also firing on a manager approving an employee's own give-back. Payload carries the display fields
    //    (type/dates) the notification renderer needs (renderers are payload-only) + the full audit facts.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-request',
      aggregateId: req.id,
      eventType: 'leave-request.admin-cancelled',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: {
        previousStatus,
        newStatus: 'cancelled',
        restoredDays,
        reason: p.reason?.trim() || null,
        cancelledByEmploymentId: p.cancelledByEmploymentId ?? null,
        leaveTypeCode: lt?.code ?? null,
        leaveTypeName: lt?.name ?? null,
        startDate: req.startDate,
        endDate: req.endDate,
      },
    });

    await applyLeavePayrollEffectsTx(tx, payrollHits, 'cancellation');
    return { previousStatus, restoredDays };
  });
}

// ═════════════════════ Edit / cancel own leave by status (item c9a19e34) ═════════════════════
// Employee self-service on their OWN leave, status-gated:
//   • PENDING  → editLeaveRequest (modify details, stays pending) + cancelOwnLeave (immediate self-withdraw).
//   • APPROVED → cancellation is routed through the manager-approved give-back flow (requestLeaveCancellation),
//                NOT an immediate unilateral self-cancel — that preserves the balance invariant + ADR-0065's
//                deliberate "a manager confirms giving back approved leave" rule. So cancelOwnLeave refuses a
//                non-pending row (the action layer sends approved rows to requestLeaveCancellation instead).
//   • REJECTED → view-only (no write path).
// The "creator-only" rule lives in the SERVICE (RLS is symmetric — a manager can SEE a subordinate's leave —
// so the subject assertion is enforced in code, mirroring requestLeaveCancellation :2614-2620). v1 restricts
// both edit and self-withdraw to PLAIN single-request rows (parentGroupId null, no per-date sub-rows, not an
// EL/REPLACEMENT type): an Emergency-Leave submission is two coupled child rows and a per-date-approval span
// carries its own decision sub-rows, so editing/withdrawing just one half would strand the other. Those groups
// keep the existing give-back / admin-cancel paths and are deferred to a later pass.

/**
 * Edit a PENDING leave request in place, keeping it pending. Subject-only (the creator). Re-runs the same
 * validation gates requestLeave applies (eligibility, backdating 0133, min-advance 0159, duration allow-list,
 * document/remark, day recompute) against the NEW details, updates the row, and regenerates the approval-step
 * chain (day count / type may have changed the scoped chain). Pending leave has NO ledger debit (the debit
 * posts only at final approval :1915) so there is nothing to reverse. Appends `leave-request.edited`
 * {before, after, diff} for the audit trail (CLAUDE.md substrate discipline).
 */
export async function editLeaveRequest(
  ctx: SessionContext, p: LeaveEditInput,
): Promise<{ leaveRequestId: string; days: number }> {
  const {leaveRequestId, days} = await withTenant(ctx, async tx => {
    if (ctx.userId && ctx.personId && !ctx.agent && !isAdmin(ctx)) {
      // This owned transaction edits a pending request and its approval steps. Access
      // configuration writers still exclude it, and the subject dependency remains exclusive.
      await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${'access-configuration:' + ctx.tenantId},0))`);
      const [principal] = await tx.execute<{current: boolean}>(sql`
        select (app.principal_snapshot_current() and app.is_self_person(${ctx.personId}::uuid)) as current
      `);
      if (principal?.current !== true) throw new LeaveEditNotAllowedError('only the employee who applied can edit their leave');
      return editLeaveRequestInTransaction(tx, ctx, p, true);
    }
    return editLeaveRequestTx(tx, ctx, p);
  });
  return {leaveRequestId, days};
}

type LeaveEditInput = {
  leaveRequestId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  reason?: string;
  /** f03e1456 — a reason picked from the list (wins over `reason`; must be active at the edit). */
  leaveReasonId?: string;
  /** f03e1456 — keep the reason the application already records (typed by hand, or a reason since renamed, deactivated or
   *  no longer ticked), text and id unchanged. Wins over both fields above. df384f3d: only while the leave type stays. */
  keepReason?: boolean;
  /** f03e1456 — the form offers the list: typed text is refused while the tenant has an active reason. */
  listedReasonOnly?: boolean;
  employeeRemark?: string;
  durationType?: LeaveDurationType;
  /** b19e17cd — the half days on the first and last dates: a value sets them, null removes them. Absent (undefined) keeps
   *  the request's own edge while the edited request is still a multi-day full-day one, and drops it otherwise. */
  halfDayEdge?: LeaveHalfDayEdge | null;
  fromTime?: string;
  toTime?: string;
  today?: string;
  /** 2e1666ba Part 3 — the event date of an Event / Lifetime Quota application. Absent ⇒ the request keeps its own. */
  eventDate?: string;
};

/** Caller-owned transaction used by the Assistant's reviewed action. */
export function editLeaveRequestTx(tx: Tx, ctx: SessionContext, p: LeaveEditInput) {
  return editLeaveRequestInTransaction(tx, ctx, p, false);
}

async function editLeaveRequestInTransaction(
  tx: Tx, ctx: SessionContext, p: LeaveEditInput, sharedAccessHeld: boolean,
): Promise<{leaveRequestId: string; days: number; eventId: string}> {
  {
    const row = await readLeaveRequestWithDependenciesTx(tx, ctx, p.leaveRequestId, () => tx
      .select({
        request: leaveRequest,
        employmentId: leaveRequest.employmentId,
        subjectPersonId: employment.personId,
        hasDateRows: sql<boolean>`exists(select 1 from ${leaveRequestDate}
          where ${leaveRequestDate.leaveRequestId} = ${leaveRequest.id})`,
        hasApprovalSteps: sql<boolean>`exists(select 1 from ${leaveApprovalStep}
          where ${leaveApprovalStep.leaveRequestId} = ${leaveRequest.id})`,
      })
      .from(leaveRequest)
      .leftJoin(employment, eq(employment.id, leaveRequest.employmentId))
      .where(eq(leaveRequest.id, p.leaveRequestId))
      .limit(1), sharedAccessHeld);

    // A visible request with a hidden or different subject still fails the creator-only rule.
    const { request: req, subjectPersonId } = row;
    if (!ctx.personId || ctx.personId !== subjectPersonId) {
      throw new LeaveEditNotAllowedError('only the employee who applied can edit their leave');
    }

    // Status gate: only a PENDING request is editable (expected_function 3.i — "available only for pending").
    if (req.status !== 'pending') throw new LeaveEditNotAllowedError(`the leave is already ${req.status}`);

    // v1 edge-case exclusions: plain single-request rows only.
    if (req.parentGroupId != null) {
      throw new LeaveEditNotAllowedError('grouped (emergency / split) leave cannot be edited here');
    }
    if (row.hasDateRows) {
      throw new LeaveEditNotAllowedError('per-date-approval leave cannot be edited here');
    }

    const [lt] = await tx
      .select({
        id: leaveType.id,
        // b3a88b4c — an edit asks the same eligibility question as a submission.
        followReplacementCredit: leaveType.followReplacementCredit,
        code: leaveType.code,
        // 3fb1a611: `role` — leaveTypeIs resolves the role first. Without it the Emergency refusal below read
        // the code alone, so a role-classified Emergency type with another code was editable in place.
        role: leaveType.role,
        // 3fb1a611 fix pass (D4): the refusal below is the DECOMPOSITION's, and requestLeave decomposes only a
        // type with no balance source — so the edit must read the same column to ask the same question.
        balanceSourceTypeId: leaveType.balanceSourceTypeId,
        // dea9ee30 — Daily Accrual on a schedule: days may be waiting to be added.
        dailySchedule: dailyLeaveScheduleSql,
        name: leaveType.name,
        archivedAt: leaveType.archivedAt,
        counting: leaveType.counting,
        eligibility: leaveType.eligibility,
        // Probation eligibility (d6bdbd55): merged into the eligibility object below (same as requestLeave).
        probationEligibility: leaveType.probationEligibility,
        dayTypeInclusion: leaveType.dayTypeInclusion,
        halfShiftFullDeduction: leaveType.halfShiftFullDeduction,
        requiresDocument: leaveType.requiresDocument,
        mandatoryAfterDays: leaveType.mandatoryAfterDays,
        employeeRemarkRequired: leaveType.employeeRemarkRequired,
        durations: leaveType.durations,
        backdatingLimitDays: leaveType.backdatingLimitDays,
        minAdvanceDays: leaveType.minAdvanceDays,
        // 7daac043: the unit the notice requirement is read in. An edit re-runs the SAME gate as submission,
        // so it must read the same column or an edit could rescue an application the submission refused.
        minAdvanceDayType: leaveType.minAdvanceDayType,
        overrideRules: leaveType.overrideRules, // 559b2b0e — whether that gate binds an administrator too
        // 0a9934e0 stage 1 — the minimum an edit is held to, the same as submission.
        minDaysPerApplication: leaveType.minDaysPerApplication,
        customMessages: leaveType.customMessages,
        // Duplicate Leave Application Restriction (d5e51c34): same-date double-booking policy — enforced below
        // after the AM/PM slot-clash guard, EXCLUDING this very request. null ⇒ 'allow'.
        duplicateApplicationPolicy: leaveType.duplicateApplicationPolicy,
        // Configurable Negative Leave Balance Validation (0ef0defd): submit/edit-time balance guard flag —
        // enforced below (excluding this very request from its own pending reservation). false ⇒ block.
        allowNegativeBalance: leaveType.allowNegativeBalance,
        maxNegativeBalance: leaveType.maxNegativeBalance,
        // Allow Unpaid Leave (a7fab30b): the edit re-splits paid/unpaid from scratch. An edit can change the
        // type, the dates, or the duration, any of which moves the boundary — carrying the old split forward
        // would leave the request claiming unpaid days it no longer has (or paying for days it cannot cover).
        allowUnpaidLeave: leaveType.allowUnpaidLeave,
        paid: leaveType.paid,
        // ea12f4c1 — No Balance: an edit measures nothing either. d5444f97 — its days are paid or unpaid as the type is.
        entitlementType: leaveType.entitlementType,
        // 2e1666ba Part 3 — an edit is measured against the Event / Lifetime Quota exactly as a submission is.
        yearCycleOverride: leaveType.yearCycleOverride,
        eventDaysPerEvent: leaveType.eventDaysPerEvent,
        eventMaxEvents: leaveType.eventMaxEvents,
        eventMaxTotalDays: leaveType.eventMaxTotalDays,
      })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!lt) throw new Error('leave type not found');
    // a32e894e — a waiting application may keep its own type after HR makes that type inactive (it is still decided
    // normally), but it cannot be moved into one that is no longer offered.
    if (lt.archivedAt != null && p.leaveTypeId !== req.leaveTypeId) throw new LeaveTypeNotOfferedError(lt.name);
    // EMERGENCY decomposes into coupled child rows — never edited in place (v1).
    // 3fb1a611 (r299) — REPLACEMENT is no longer refused here. Only a PENDING leave reaches this function, and a
    // pending Replacement Leave has consumed nothing (the register is consumed at final approval), so editing it
    // is the same re-validation every other type gets — including the balance guard against Available.
    //
    // 3fb1a611 fix pass (D4) — …and EMERGENCY is refused only where it DECOMPOSES. requestLeave splits an
    // Emergency application into ANNUAL / UNPAID children ONLY when the type has no balance source
    // (`leaveTypeIs(lt, 'emergency') && lt.balanceSourceTypeId == null`, the branch into requestEmergencyLeave);
    // with a source set it is saved as ONE ordinary request against that source and every gate below applies
    // to it as to any other type. r299 added `role` to this read, which made production's role-classified `EL`
    // (a code the old code-only check never matched, so it was editable on main) refuse even where it had never
    // decomposed. The condition is requestLeave's, verbatim, so an edit refuses exactly what a submission splits.
    if (leaveTypeIs(lt, 'emergency') && lt.balanceSourceTypeId == null) {
      throw new LeaveEditNotAllowedError('this leave type cannot be edited here');
    }

    // ── Re-validate the NEW details (fail fast, same gates + errors as requestLeave) ─────────────────────
    const baseElig = (lt.eligibility ?? null) as LeaveEligibility | null;
    const probation = (lt.probationEligibility ?? null) as ProbationEligibility | null;
    const elig: LeaveEligibility | null =
      baseElig || probation ? { ...(baseElig ?? {}), ...(probation ? { probation } : {}) } : null;
    const followsCredit = await followingReplacementLeaveAllowedTx(tx, ctx, lt, req.employmentId, p.today ?? todayInKualaLumpur());
    if (!followsCredit && elig && hasAnyEligibilityRestriction(elig)) {
      const [emp] = await tx
        .select({
          gender: person.gender,
          marital: person.maritalStatus,
          hiredOn: employment.hiredOn,
          confirmationDate: employment.confirmationDate,
          finalConfirmationDate: employment.finalConfirmationDate,
          // Organisation Assignment criteria: the eight org columns live ON employment (already the FROM root),
          // so widening this existing SELECT is sufficient — no new join, no as-of choice.
          orgDivision: employment.orgDivision,
          orgBranch: employment.orgBranch,
          orgRegion: employment.orgRegion,
          orgLine: employment.orgLine,
          orgSection: employment.orgSection,
          orgTeam: employment.orgTeam,
          orgBase: employment.orgBase,
          employmentCategory: employment.employmentCategory,
        })
        .from(employment)
        .innerJoin(person, eq(person.id, employment.personId))
        .where(eq(employment.id, req.employmentId))
        .limit(1);
      assertEligible(elig, emp, p.startDate);
    }

    // Marriage Leave (72fca31d rule 2) — the edit re-runs the SAME gate as submission, or an edit could
    // rescue an application the submission would refuse: `p.leaveTypeId` may differ from the row's own
    // type, so editing some other pending request INTO Marriage Leave is a second pending claim just as
    // surely as a fresh submission. The request being edited is itself pending, so it is excluded — it
    // must not count as its own duplicate.
    await assertNoPendingMarriageLeave(tx, {
      lt,
      employmentId: req.employmentId,
      excludeRequestId: req.id,
    });

    const today = p.today ?? todayInKualaLumpur();
    // The submission's leave-year gate (9aa894a4, 4b0e76ae; its full reason is beside the same check in requestLeave):
    // an employee cannot move a request into a leave year after today's, which would reduce the days they carry
    // forward. An HR admin editing their own request keeps the submission's bypass.
    const editLeaveYear = Number(p.startDate.slice(0, 4));
    if (editLeaveYear > Number(today.slice(0, 4)) && !isAdmin(ctx)) throw new LeaveYearNotOpenError(editLeaveYear);
    if (!isAdmin(ctx) && exceedsBackdatingLimit(p.startDate, today, lt.backdatingLimitDays ?? null)) {
      throw new LeaveBackdatingNotAllowedError(
        lt.backdatingLimitDays!,
        lt.name,
        // a32e894e Stage 1 (owner-approved plan): the custom message is no longer shown (its box is gone from Application Timing); the standard message, which names the rule and the limit, is. Stored text is kept, unread.
        undefined,
      );
    }
    // 7daac043 — the notice gate reads its configured UNIT here too, with the same guarded resolution as
    // requestLeave: no extra query on the calendar path, and none for a backdated start whose notice window
    // is empty either way.
    //
    // 559b2b0e (D5) — an application that waits for a decision is not converted; it is refused, as before. Where HR's setting
    // turns too little notice into Emergency Leave, the refusal binds an administrator as well: their pass would keep the
    // application under a type that a new one with the same dates could not have. Without the setting the pass stays, and so it
    // does for an administrator's edit that moves neither the start date nor the leave type: the notice was given when it was sent.
    const moved = p.startDate !== req.startDate || p.leaveTypeId !== req.leaveTypeId;
    const heldToNotice = !isAdmin(ctx) || (moved && noticeConversionRule(lt, p.leaveTypeId) !== null);
    const editMinAdvance = lt.minAdvanceDays ?? null;
    const editDayType = resolveAdvanceNoticeDayType(lt.minAdvanceDayType);
    let editNoticeSchedule: LeaveResolvedSchedule | undefined;
    let editNoticeRotation: LeaveResolvedSchedule['rotationKindOn'];
    let editNoticeRoster: number[] | undefined;
    let editNoticeHolidays: Set<string> | undefined;
    if (heldToNotice && editMinAdvance != null && editDayType === 'working_days' && p.startDate > today) {
      editNoticeSchedule = await resolveSchedule(tx, req.employmentId);
      editNoticeRoster = [...new Set([...editNoticeSchedule.workingDaysIso, ...editNoticeSchedule.halfDaysIso])];
      editNoticeRotation = editNoticeSchedule.rotationKindOn;
      editNoticeHolidays = await resolveHolidaySet(tx, req.employmentId, today, p.startDate);
    }
    if (
      heldToNotice &&
      editMinAdvance != null && noticeDaysGiven(today,p.startDate,editDayType,editNoticeRoster,editNoticeHolidays,editNoticeRotation) < editMinAdvance
    ) {
      throw new LeaveAdvanceNoticeRequiredError(
        lt.minAdvanceDays!,
        lt.name,
        // a32e894e Stage 1 (owner-approved plan): the custom message is no longer shown (its box is gone from Application Timing); the standard message, which names the rule and the limit, is. Stored text is kept, unread.
        undefined,
        editDayType,
      );
    }

    const durationType: LeaveDurationType = p.durationType ?? 'full_day';
    let fromTime: string | null = null;
    let toTime: string | null = null;
    let hours: number | null = null;
    if (durationType === 'hourly') {
      if (p.fromTime || p.toTime) {
        hours = hoursBetween(p.fromTime ?? '', p.toTime ?? '');
        fromTime = (p.fromTime ?? '').slice(0, 5);
        toTime = (p.toTime ?? '').slice(0, 5);
      } else {
        throw new HourlyLeaveTimeRangeError();
      }
    }
    if (durationType !== 'full_day') {
      if (!leaveTypeAllowsDuration(lt, durationType)) throw new LeaveDurationNotAllowedError();
      if (p.startDate !== p.endDate) {
        throw new Error('Half-day and hourly leave must be a single day (start and end dates must match)');
      }
    }
    // b19e17cd — the edited half day on the first or last date (see LeaveEditInput.halfDayEdge), held to the same
    // allow-list, shape and working-day rules as a submission.
    const keptEdge = isLeaveHalfDayEdge(req.halfDayEdge) && durationType === 'full_day' && p.startDate < p.endDate
      ? req.halfDayEdge : null;
    const halfDayEdge: LeaveHalfDayEdge | null = p.halfDayEdge === undefined ? keptEdge : p.halfDayEdge;
    assertLeaveHalfDayEdgeAllowed(lt, { startDate: p.startDate, endDate: p.endDate, halfDayEdge }, durationType);
    const edgeSpan = { startDate: p.startDate, endDate: p.endDate, halfDayEdge };

    let workingDayCount: number | null = null;
    let workingDayWeight: number | null = null;
    // c3d7050f — an edit counts the days again, so it is charged under, and stamped with, the rule as it is now.
    let halfShiftFullDeduction: boolean | null = null;
    // 54667f1a — the rule it was charged under. Without a stamp that is the company's old setting, so its history says when an
    // edit moved a half-day shift from 1 day to 0.5.
    let chargedHalfShiftFull = req.halfShiftFullDeduction;
    if (lt.counting === 'working_days') {
      const hols = await resolveHolidaySet(tx, req.employmentId, p.startDate, p.endDate);
      const stored = editNoticeSchedule ?? await resolveSchedule(tx, req.employmentId);
      const sched = scheduleForLeaveType(stored, lt);
      halfShiftFullDeduction = sched.halfCountsFull;
      if (stored.halfCountsFull) chargedHalfShiftFull ??= true;
      const incl = normalizeDayTypeInclusion(lt.dayTypeInclusion);
      if (durationType === 'full_day') {
        assertLeaveHalfDayEdgeCounted(edgeSpan, lt.counting, sched, hols, incl);
        workingDayWeight = halfDayEdge
          ? edgeAwareSpanDays(edgeSpan, lt.counting, sched, hols, incl)
          : workingDaysWeighted(p.startDate, p.endDate, hols, sched, incl);
      } else {
        workingDayCount = eachDate(p.startDate, p.endDate).filter((d) => isDeductibleDay(d, sched, hols, incl)).length;
      }
    }

    let days: number;
    if (durationType === 'full_day') {
      days = lt.counting === 'working_days'
        ? workingDayWeight!
        : halfDayEdge ? edgeAwareSpanDays(edgeSpan, 'calendar_days', null, null) : dayCount(p.startDate, p.endDate);
      for (const half of leaveHalfDayEdgeDays(edgeSpan)) {
        await assertNoLeaveSlotConflictTx(tx,{employmentId:req.employmentId,date:half.date,slot:half.slot,excludeRequestId:req.id});
      }
    } else {
      if (lt.counting === 'working_days' && workingDayCount === 0) throw new LeaveNoDaysInRangeError();
      if (durationType === 'hourly') {
        const h = hours ?? 0;
        if (!(h > 0 && h <= 24)) throw new Error('Hourly leave must be more than 0 and at most 24 hours');
        days = Math.round((h / DEFAULT_STANDARD_HOURS) * 100) / 100;
      } else {
        days = 0.5;
      }
      // AM/PM same-date conflict guard, EXCLUDING this very request (an edit must not clash with itself).
      await assertNoLeaveSlotConflictTx(tx,{employmentId:req.employmentId,date:p.startDate,slot:durationType,excludeRequestId:req.id});
    }

    // Duplicate Leave Application Restriction (d5e51c34): mirror of the requestLeave guard, EXCLUDING this very
    // request (an edit must not clash with itself). Runs for ALL durations. Range-overlap (not same-slot) of a
    // pending/approved application; 'restrict_same' scopes to the SAME type, 'restrict_any' matches any type.
    // 'allow'/null ⇒ no extra check. Fires for admins too (data-integrity rule, not a permission).
    const dupPolicy = lt.duplicateApplicationPolicy ?? 'allow';
    if (dupPolicy === 'restrict_same' || dupPolicy === 'restrict_any') {
      const overlap = await tx
        .select({ id: leaveRequest.id })
        .from(leaveRequest)
        .where(
          and(
            eq(leaveRequest.employmentId, req.employmentId),
            inArray(leaveRequest.status, ['pending', 'approved']),
            lte(leaveRequest.startDate, p.endDate),
            gte(leaveRequest.endDate, p.startDate),
            sql`${leaveRequest.id} <> ${req.id}`,
            ...(dupPolicy === 'restrict_same' ? [eq(leaveRequest.leaveTypeId, p.leaveTypeId)] : []),
          ),
        )
        .limit(1);
      if (overlap.length > 0) throw new DuplicateLeaveApplicationError();
    }

    if (days <= 0) throw new LeaveNoDaysInRangeError();
    // 0a9934e0 stage 1 — the same minimum on an edit, measured on the edited days (Emergency exempt).
    assertMinDaysPerApplication(lt, { days, duration: durationType });

    // Configurable Negative Leave Balance Validation (0ef0defd): submit/edit-time balance guard, mirroring the
    // requestLeave check. availableLeaveBalance EXCLUDES this very request (req.id) from its own pending
    // reservation, so the NEW days are re-checked against everything else. allow_negative_balance=false ⇒ block
    // an edit that would take the balance negative; =true ⇒ skip. round2 matches the leave math.
    // Allow Unpaid Leave (a7fab30b) mirrors requestLeave: when on it supersedes the block and re-measures the
    // uncovered part instead, against the resolved balance source (cdf9ca48) and excluding this request's own
    // reservation. Recomputed rather than carried, since the edit may have changed the days or the type.
    let unpaidDays = 0;
    // 2e1666ba Part 3 — an Event / Lifetime Quota type: the quota left for this event, this request excluded.
    const noBalance = leaveTypeHasNoBalance(lt);
    const editEventConfig = noBalance ? null : eventQuotaConfig(lt);
    const editEventQuota = editEventConfig
      ? await readEventQuotaTx(tx, { employmentId: req.employmentId, leaveTypeId: p.leaveTypeId, eventDate: requireEventDate(lt.name, p.eventDate ?? req.eventDate), excludeRequestId: req.id }, editEventConfig)
      : null;
    // dea9ee30 — as requestLeave: with the Daily Accrual days earned and not added yet, when the balance does not cover the edited days.
    let earned = NO_DAYS_WAITING;
    const editAvailable = async (): Promise<number> => {
      const available = await availableLeaveBalance(tx, req.employmentId, p.leaveTypeId, req.id);
      if (available < days) earned = await daysNotAddedTx(tx, ctx, { schedule: lt.dailySchedule, employmentId: req.employmentId, today, write: true });
      return round2(available + earned.days);
    };
    if (noBalance) {
      // d5444f97 — the edited application follows the leave type as it is now, as an edit does for every other rule.
      unpaidDays = leaveTypeEveryDayUnpaid(lt) ? days : 0;
    } else if (lt.allowUnpaidLeave === true) {
      const available = editEventQuota ? editEventQuota.available : await editAvailable();
      unpaidDays = round2(Math.max(0, days - Math.max(0, available)));
    } else if (editEventQuota) {
      assertEventQuotaCovers(lt.name, editEventQuota, days);
    } else if (lt.allowNegativeBalance === false) {
      const available = await editAvailable();
      if (round2(available - days) < 0) throw new InsufficientLeaveBalanceOnSubmitError();
    } else if (lt.allowNegativeBalance === true && lt.maxNegativeBalance != null) {
      // bc512dc3 — the floor applies to an EDIT too, or an application refused at submission could be
      // resubmitted as an edit and land past the limit. Excludes this request's own reservation, exactly
      // as the branch above does.
      const available = await editAvailable();
      enforceMaxNegativeBalance({ name: lt.name, maxNegativeBalance: lt.maxNegativeBalance }, { available, requestedDays: days });
    }

    // Document + remark gates (identical to requestLeave). hasDocument = an attachment already exists on this
    // request (edit does not re-upload; changing to a doc-required type with no attachment is refused).
    const mandatoryAfter = lt.mandatoryAfterDays;
    if (lt.requiresDocument && (mandatoryAfter == null || mandatoryAfter === 0 || days > mandatoryAfter)) {
      const [attachment] = await tx
        .select({ id: leaveRequestAttachment.id })
        .from(leaveRequestAttachment)
        .where(eq(leaveRequestAttachment.leaveRequestId, req.id))
        .limit(1);
      if (!attachment) throw new LeaveDocumentRequiredError(lt.name, mandatoryAfter ?? undefined);
    }
    const employeeRemark = p.employeeRemark?.trim() || null;

    // f03e1456, df384f3d — the reason the edited application records, by the Reason setting of the leave type it is on now:
    // kept as it is (text and id) while the type stays, a listed reason read now (active, offered by this type; its current
    // name), or typed text as before.
    const editedReason = await resolveLeaveReasonForApplicationTx(tx, {
      leaveType: lt,
      leaveReasonId: p.leaveReasonId,
      reason: p.reason?.trim() || null,
      listedOnly: p.listedReasonOnly,
      keep: p.keepReason,
      recorded: { leaveTypeId: req.leaveTypeId, reason: req.reason, leaveReasonId: req.leaveReasonId },
    });
    assertLeaveReasonOrRemark(lt, editedReason.reason, employeeRemark);

    // Resolve the new chain under the existing subject/configuration locks before writing any rows.
    const { steps: approvalSteps, cc: approvalCc } = await prepareApprovalSteps(tx, ctx.tenantId, req.id, req.employmentId, p.leaveTypeId, days);

    // ── Apply the edit ───────────────────────────────────────────────────────────────────────────────────
    const halfShiftRuleChanged = (chargedHalfShiftFull ?? false) !== (halfShiftFullDeduction ?? false);
    const before = {
      leaveTypeId: req.leaveTypeId,
      startDate: req.startDate,
      endDate: req.endDate,
      days: Number(req.days),
      durationType: req.durationType,
      // b19e17cd — recorded only when the request had or now has a half-day edge, so every other edited
      // payload is byte-identical to before.
      ...(req.halfDayEdge != null || halfDayEdge != null ? { halfDayEdge: req.halfDayEdge ?? null } : {}),
      // c3d7050f — recorded only when the half-day-shift rule itself changed with the edit.
      ...(halfShiftRuleChanged ? { halfShiftFullDeduction: chargedHalfShiftFull } : {}),
      reason: req.reason,
      leaveReasonId: req.leaveReasonId,
      employeeRemark: req.employeeRemark,
    };
    await tx
      .update(leaveRequest)
      .set({
        leaveTypeId: p.leaveTypeId,
        startDate: p.startDate,
        endDate: p.endDate,
        days: days.toFixed(2),
        durationType,
        halfDayEdge,
        halfShiftFullDeduction,
        hours: hours != null ? hours.toFixed(2) : null,
        fromTime,
        toTime,
        reason: editedReason.reason,
        leaveReasonId: editedReason.leaveReasonId,
        employeeRemark,
        // Allow Unpaid Leave (a7fab30b): the re-measured split. Written unconditionally (0 ⇒ NULL) so an edit
        // that moves the request onto a type without the setting, or back inside the balance, CLEARS a stale
        // unpaid portion rather than leaving it to be honoured at approval. d5444f97: paid days of a No Balance type are
        // recorded as 0, not as nothing.
        unpaidDays: unpaidDays || noBalance ? unpaidDays.toFixed(2) : null,
        // 2e1666ba Part 3 — the event the quota was measured for; NULL once the request is on any other type.
        eventDate: editEventQuota ? editEventQuota.eventDate : null,
        // d2736b4c — the CC people follow the re-resolved routing, exactly as the steps below do.
        approvalCc,
      })
      .where(eq(leaveRequest.id, req.id));

    // Regenerate the approval-step chain from scratch — the day count / leave type may now resolve a different
    // scoped chain. A previous step may already have approved the old version of the pending request.
    if (row.hasApprovalSteps) await tx.delete(leaveApprovalStep).where(eq(leaveApprovalStep.leaveRequestId, req.id));
    if (approvalSteps.length > 0) await tx.insert(leaveApprovalStep).values(approvalSteps);

    const after = {
      leaveTypeId: p.leaveTypeId,
      startDate: p.startDate,
      endDate: p.endDate,
      days,
      durationType,
      ...(req.halfDayEdge != null || halfDayEdge != null ? { halfDayEdge } : {}),
      ...(halfShiftRuleChanged ? { halfShiftFullDeduction } : {}),
      reason: editedReason.reason,
      leaveReasonId: editedReason.leaveReasonId,
      employeeRemark,
    };
    const diff: Record<string, { before: unknown; after: unknown }> = {};
    for (const k of Object.keys(after) as (keyof typeof after)[]) {
      if ((before as Record<string, unknown>)[k] !== (after as Record<string, unknown>)[k]) {
        diff[k] = { before: (before as Record<string, unknown>)[k], after: (after as Record<string, unknown>)[k] };
      }
    }
    await earned.record();
    const eventId = await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-request',
      aggregateId: req.id,
      eventType: 'leave-request.edited',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { before, after, diff },
    }, { returnId: true });

    return { leaveRequestId: req.id, days, eventId };
  }
}

/**
 * Employee self-withdrawal of their OWN PENDING leave — an immediate cancel (no approval workflow), because a
 * pending request was never approved so there is nothing for a manager to confirm giving back. Subject-only.
 * Restricted to PENDING (an approved row must go through requestLeaveCancellation's manager-approved give-back,
 * per Option A / ADR-0065). Pending leave has no ledger debit (net 0 ⇒ nothing to restore); the net-sum
 * reversal is kept for defense-in-depth. Appends a DISTINCT `leave-request.self-cancelled` event (separate
 * from admin-cancelled + give-back) so the notification registry can key "notify approver + HR" (req 4.v).
 */
export async function cancelOwnLeave(
  ctx: SessionContext,
  p: { leaveRequestId: string },
  /** D5(a): a caller's transaction (the mobile command receipt). Omitted ⇒ its own, as before. */
  existingTx?: Tx,
): Promise<{ previousStatus: 'pending'; restoredDays: number }> {
  const { previousStatus, restoredDays } = await withLeaveTx(ctx, existingTx, (tx) => cancelOwnLeaveTx(tx, ctx, p));
  return { previousStatus, restoredDays };
}

/** cancelOwnLeave in the caller's transaction (ADR-0151): the Assistant's leave-cancellation review commits
 *  the cancellation and its own receipt together, so the self-cancelled event id is returned for that receipt. */
export async function cancelOwnLeaveTx(
  tx: Tx,
  ctx: SessionContext,
  p: { leaveRequestId: string },
): Promise<{ previousStatus: 'pending'; restoredDays: number; eventId: string }> {
  {
    await lockLeaveRequestDependenciesTx(tx, ctx, p.leaveRequestId);
    const [req] = await tx.select().from(leaveRequest).where(eq(leaveRequest.id, p.leaveRequestId)).limit(1);
    if (!req) throw new Error('leave request not found (or not visible)');

    // Subject-only (creator). Enforced in code (RLS is symmetric).
    const subjectPersonId = await personIdForEmployment(tx, req.employmentId);
    if (!ctx.personId || ctx.personId !== subjectPersonId) {
      throw new LeaveCancellationNotAllowedError('only the employee can cancel their own leave', 'not_yours');
    }

    // Status gate: PENDING only. An approved row is routed to the give-back flow at the action layer.
    // r301 (83511d3b): each refusal carries its reason, so the screen can say which.
    if (req.status !== 'pending') {
      throw req.status === 'approved'
        ? new LeaveCancellationNotAllowedError('approved leave must be cancelled through the give-back flow', 'already_approved')
        : new LeaveCancellationNotAllowedError(`the leave is already ${req.status}`, 'already_final');
    }
    // v1: plain single-request rows only (an EL child would strand its sibling).
    if (req.parentGroupId != null) {
      throw new LeaveCancellationNotAllowedError('grouped (emergency / split) leave cannot be cancelled here', 'grouped');
    }

    const [lt] = await tx
      .select({ code: leaveType.code, name: leaveType.name })
      .from(leaveType)
      .where(eq(leaveType.id, req.leaveTypeId))
      .limit(1);

    const payrollHits = await lockPayrollForWholeCancellationTx(tx, req);

    // Reverse the NET ledger debit (net 0 for pending ⇒ restoredDays 0; kept robust for defense-in-depth).
    const [netRow] = await tx
      .select({ net: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
      .from(leaveLedger)
      .where(eq(leaveLedger.sourceRequestId, req.id));
    const net = Number(netRow?.net ?? 0);
    let restoredDays = 0;
    if (net < 0) {
      restoredDays = round2(-net);
      await tx.insert(leaveLedger).values({
        tenantId: ctx.tenantId,
        employmentId: req.employmentId,
        // Balance Deduction Source (cdf9ca48): same ledger the approval debited (see the give-back path).
        leaveTypeId: await resolveBalanceSourceTypeId(tx, req.leaveTypeId),
        entryType: 'debit',
        days: restoredDays.toFixed(2),
        sourceRequestId: req.id,
        effectiveOn: req.startDate,
      });
    }
    // 2e1666ba Part 3 — and the approval's event-quota credit goes with the days (no-op for any other leave).
    await releaseEventQuotaCreditTx(tx, ctx, req, restoredDays);

    await tx.update(leaveRequest).set({ status: 'cancelled' }).where(eq(leaveRequest.id, req.id));
    await cancelRemainingLeaveDatesTx(tx, req.id);

    // Substrate: distinct self-cancelled event (audit + notification key). Carries the display fields the
    // approver/HR notification renderer needs (payload-only renderers).
    const eventId = await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-request',
      aggregateId: req.id,
      eventType: 'leave-request.self-cancelled',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: {
        previousStatus: 'pending',
        newStatus: 'cancelled',
        restoredDays,
        leaveTypeCode: lt?.code ?? null,
        leaveTypeName: lt?.name ?? null,
        startDate: req.startDate,
        endDate: req.endDate,
      },
    }, { returnId: true });

    await applyLeavePayrollEffectsTx(tx, payrollHits, 'cancellation');
    return { previousStatus: 'pending', restoredDays, eventId };
  }
}

// ───────────────────── Leave-year boundary (STATUTORY-SOURCES §5) ─────────────────────

/** Types granted as standing yearly entitlements; situational types are claimed per event.
 *  r299 (3de1453a): the EARNED ACCRUAL sweep no longer reads this — it asks `creditRunCovers` (lib/leave-earning.ts).
 *  `openLeaveYear` still does, deliberately; see `isEarnedAccrualType`'s header. */
export const STANDING_LEAVE_CODES = ['ANNUAL', 'SICK', 'HOSPITALIZATION'] as const;

/**
 * Carry-forward-report feature — reason codes stamped on the AUTOMATIC negative `adjustment` rows the
 * carry-forward engine posts (openLeaveYear cap-excess, accrueEarnedLeave 2D-3 cap-excess, and
 * expireCarriedLeave's later expiry forfeit). Prefixed `sys:` — no human would type this, and
 * grantAdHocLeave only ever writes POSITIVE days (validated `days <= 0` throws), so a machine-forfeit
 * reason can never collide with a human festive-grant reason under the (leaveTypeId, effectiveOn,
 * reason) idempotency key — the shape grantAdHocLeave used before 38f1fd40 retired it, and the one any
 * future grant path should reuse. Purely additive tagging — no behaviour
 * change to any forfeit amount, timing, or idempotency check (all of which stay reason-blind).
 */
export const CARRY_FORFEIT_REASON_CAP = 'sys:carry_forward_cap';
export const CARRY_FORFEIT_REASON_EXPIRY = 'sys:carry_forward_expiry';
/**
 * LEGACY / READ-ONLY — DO NOT DELETE. NOTHING WRITES THIS ANY MORE, AND THAT IS NOT A REASON TO REMOVE IT.
 *
 * Leave Type Expiry Field (fec49317) — the reason stamped on the automatic negative `adjustment` the
 * expireAgedLeave sweep used to post when an earned portion lapsed `leave_type.expiry_value expiry_unit`
 * after the date it was earned. c459bff9 REMOVED the writer (the sweep, the columns, the screen) as an
 * intentional reset ahead of a new expiry framework. The constant and its READERS stay, because rows
 * carrying this reason are transactions employees have already seen and deleting the constant would
 * silently rewrite that history:
 *   - core/read.ts classifyLedgerAdjustment would fall through to 'config', so every past AUTOMATIC forfeit
 *     would render as a MANUAL HR adjustment;
 *   - core/read.ts agedForfeited would drop out of the `forfeited` fold and the reconciliation identity
 *     `entitlement + carried + otherAdjustments - taken - forfeited = balance` would stop balancing;
 *   - a2cSupersededReasonCond would stop superseding those rows in the first-year Anniversary-to-Calendar
 *     correction, changing first-year entitlement figures.
 * A new expiry framework MUST mint its own reason code rather than reusing this one — that is what keeps
 * old and new forfeits distinguishable. Reason-blind readers (leaveBalance, leaveEntitlementBreakdown)
 * treat it exactly like any other negative adjustment: the day left the balance but stays a real ledger
 * row, so it remains visible in reports.
 */
export const AGED_FORFEIT_REASON = 'sys:leave_type_expiry';

/**
 * 508d3acd — the reason stamped on a compensating adjustment that REVERSES an entitlement grant the leave
 * type's own identity conditions should never have produced. `sys:`-prefixed like every other machine
 * reason: no human types it, so it can never collide with an operator's own adjustment reason.
 *
 * ⚠️ IT REVERSES, IT DOES NOT DELETE. The wrong accrual row stays exactly where it is and a negative
 * `adjustment` is posted beside it, so the ledger still says what happened and when — 6574c6b4's rule
 * that the ledger is the record, not a working figure to be tidied. An operator reading the balance sees
 * both lines and the reason, which is the only way a 98-day correction is explainable six months later.
 */
export const INELIGIBLE_GRANT_REVERSAL_REASON = 'sys:ineligible_grant_reversal';
/**
 * Configurable Earned Leave Entitlement Rules (feedback 49809272) — reason PREFIX stamped on the
 * compensating `adjustment` rows `reprojectEntitlementForPolicy` posts when an admin corrects an
 * entitlement policy IN PLACE (updateLeavePolicy). The full reason is `sys:policy_recalc:<policyId>` so
 * the audit trail names the exact policy version that drove the correction. `sys:`-prefixed like the
 * forfeit codes above, so it can never collide with a human festive-grant reason. Rows carrying this
 * prefix count as "already granted this cycle" in BOTH the recalc's own delta (idempotency — a re-saved
 * identical correction computes delta 0) and accrueEarnedLeave's top-up sum (so the monthly cron never
 * re-grants a delta the recalc already posted).
 */
export const POLICY_RECALC_REASON_PREFIX = 'sys:policy_recalc';

/** R45 7527ea5f — reason prefix for the PROFILE-triggered recalc (reprojectEntitlementForEmployment): when
 *  an employee's grade / grade group / employment type / confirmation status / hire date changes, the current
 *  cycle is re-projected and a compensating `adjustment` (reason `sys:profile_recalc:<employmentId>`) is
 *  posted. Same `sys:` family as the policy prefix — counts as "already granted this cycle" everywhere the
 *  policy prefix does, so the two recalc paths (and the accrual cron) stay mutually idempotent.
 *
 *  r389 (62a1bec1) — ⚠️ NOT ONLY A PROFILE CHANGE. `reprojectEntitlementForLeaveTypeCohort` reaches every
 *  employment through `reprojectEntitlementForEmployment`, so an entitlement TABLE being created, an
 *  eligibility rule being written or an earning method being saved stamps this same prefix (production:
 *  EMP-0004's +0.32 on 2026-09-20 followed `entitlement_template_created`). Any caption shared by these rows
 *  may say only what is true of every one of them: the entitlement was recalculated automatically. */
export const PROFILE_RECALC_REASON_PREFIX = 'sys:profile_recalc';

/** Drizzle predicate: a `leave_ledger.reason` stamped by EITHER recalc path (policy or profile). Both count
 *  as already-materialized entitlement, so the delta math sees them and never double-posts. */
export const recalcAdjustmentReasonCond = () =>
  or(
    like(leaveLedger.reason, `${POLICY_RECALC_REASON_PREFIX}:%`),
    like(leaveLedger.reason, `${PROFILE_RECALC_REASON_PREFIX}:%`),
  );

/**
 * r389 (62a1bec1) — WHAT THE ENGINES COUNT AS ENTITLEMENT ALREADY GRANTED THIS CYCLE, as ONE predicate.
 *
 * An `accrual` row, or an `adjustment` row stamped by either automatic recalculation (policy or profile).
 * The accrual run's `already` sum and `reprojectEntitlementForEmployment`'s `alreadyPosted` fetch each
 * spelled this out by hand; both now call this, byte-identical SQL, so neither can drift from the other or
 * from the read model below, which is built ON it.
 *
 * ⚠️ `in_lieu_accrual` IS DELIBERATELY NOT HERE, and adding it would be a ledger change, not a tidy-up. A
 * Leave Credit (core/toil.ts — the only writer, and only ever onto the Replacement type) is time off in
 * lieu of a day WORKED, never entitlement. Summed into `alreadyPosted`, a profile save on a Replacement
 * type that has a table would compute `expected − (grants + credits)` and claw the credits back. The read
 * model adds them on top (`isEarnedToDateRow`), exactly as Earned to Date always has.
 */
export const entitlementGrantedRowCond = () =>
  or(eq(leaveLedger.entryType, 'accrual'), and(eq(leaveLedger.entryType, 'adjustment'), recalcAdjustmentReasonCond()));

/** r389 — WHICH automatic entitlement recalculation a reason names, or null for anything else. The prefix is
 *  matched WITH its separator (as `recalcAdjustmentReasonCond` does), so a typed reason that merely starts
 *  with the same letters stays HR's own. */
export function entitlementRecalcKind(reason: string | null): 'policy_recalc' | 'profile_recalc' | null {
  const r = reason ?? '';
  if (r.startsWith(`${POLICY_RECALC_REASON_PREFIX}:`)) return 'policy_recalc';
  if (r.startsWith(`${PROFILE_RECALC_REASON_PREFIX}:`)) return 'profile_recalc';
  return null;
}

/**
 * r389 (62a1bec1) — HAS AN ANNIVERSARY-TO-CALENDAR CORRECTION SUPERSEDED THE RECALCULATIONS DATED ON OR
 * BEFORE A GIVEN DAY? Built once over ONE (employment, leave type)'s rows; returns the question as a function
 * of a row's `effectiveOn`.
 *
 * WHY THE READ MODEL HAS TO ASK. `reprojectA2cEntitlement` treats every earlier policy/profile recalc row in
 * the calendar window [1 Jan, asOf] as SUPERSEDED: its accrual-class top-up brings Earned to the up-front
 * target WITHOUT them, and its `adjustment` row (one combined row, also covering forfeits — it cannot be
 * split) reverses them. Counting those superseded rows as Earned would overstate Earned by exactly what the
 * reversal takes back, and the reversal would sit under Adjustments as the balancing figure: f3a64d90's
 * reporter case (target 19.73, a stale −9.50 recalc) would read Earned 10.23 with Adjustments +9.50 — the
 * very mismatch r389 exists to remove, moved one screen over. A superseded recalc row therefore stays where
 * it always was, beside its reversal as an automatic correction, and the two net to nothing there.
 *
 * THE RULE, read straight off the engine: an `sys:a2c_recalc:*` row (either class — a correction that wrote
 * only an accrual delta had superseded rows netting to zero, and they still belong beside it) dated D
 * supersedes every recalc row dated in [1 Jan of D's year, D]. Rows the read cannot see (outside the window
 * it fetched) decide nothing, so an as-at date BEFORE the correction still shows the recalc as earned — which
 * is what was true on that date.
 *
 * Production 2026: zero `sys:a2c_recalc` rows, so this changes no figure there today; it keeps an existing
 * promise (test/leave-a2c-entitlement.test.ts, YTD 19.73) true for the first tenant that switches a type with
 * recalculated balances to Anniversary to Calendar.
 */
export function a2cSupersessionOf(
  rows: readonly { reason: string | null; effectiveOn: string }[],
): (effectiveOn: string) => boolean {
  const latestByYear = new Map<string, string>();
  for (const r of rows) {
    if (!(r.reason ?? '').startsWith(`${A2C_RECALC_REASON_PREFIX}:`)) continue;
    const year = r.effectiveOn.slice(0, 4);
    const prev = latestByYear.get(year);
    if (prev == null || r.effectiveOn > prev) latestByYear.set(year, r.effectiveOn);
  }
  if (latestByYear.size === 0) return () => false;
  return (effectiveOn) => {
    const horizon = latestByYear.get(effectiveOn.slice(0, 4));
    return horizon != null && effectiveOn <= horizon;
  };
}

/**
 * r389 (62a1bec1) — THE ONE DEFINITION OF AN "EARNED TO DATE" LEDGER ROW, for every screen.
 *
 * The engines already treated an automatic recalculation as entitlement granted (`entitlementGrantedRowCond`:
 * the accrual run tops up AROUND it, the reprojection's delta includes it). The read model counted only
 * `accrual` / `in_lieu_accrual` and filed the recalculation under Adjustments, so one ledger read three ways:
 * EMP-0004 / Annual Leave — 11.18 accrual, +0.32 `sys:profile_recalc`, 0.50 accrual — showed Earned 11.50 /
 * Adjustment 0.00 on Employee Balances and Earned 11.68 + Adjustments 0.32 in the Explain panel, where the
 * engines had granted 12.00.
 *
 * Earned to Date = what the engines count as granted (`entitlementGrantedRowCond`) + Leave Credits
 * (`in_lieu_accrual`), MINUS a recalculation an Anniversary-to-Calendar correction has since superseded (see
 * `a2cSupersessionOf`; pass its result — omit it only where no a2c row can exist). Both read paths use this:
 * the breakdown's ledger walk (core/read.ts leaveEntitlementBreakdown) and `leaveBalances`' `accrued`.
 *
 * Pure regrouping: every row still lands in exactly one bucket, so `balance` and the reconciliation identity
 * are untouched; only which line a recalculation is printed under moves.
 */
export function isEarnedToDateRow(
  r: { entryType: string; reason: string | null; effectiveOn: string },
  supersededByA2c: (effectiveOn: string) => boolean = () => false,
): boolean {
  if (r.entryType === 'in_lieu_accrual') return true;
  if (!isEntitlementGrantedRow(r)) return false;
  return r.entryType === 'accrual' || !supersededByA2c(r.effectiveOn);
}

/** r389 — `entitlementGrantedRowCond` for a row already in memory. The two are one rule in two languages;
 *  test/r389-recalc-earned-to-date.test.ts asserts they select exactly the same rows off a real ledger. */
export function isEntitlementGrantedRow(r: { entryType: string; reason: string | null }): boolean {
  return r.entryType === 'accrual' || (r.entryType === 'adjustment' && entitlementRecalcKind(r.reason) != null);
}

/**
 * 35b7af0a group 3 — `serviceYearsAt` and `completedYearsAt` are DEFINED in `lib/completed-years.ts` and
 * only re-exported here. The Create New Employee wizard is a client component and cannot import this module
 * (it pulls in the database), so the Age figure the reporter asked for could not exist there at all; moving
 * the two-line calendar math to a client-safe module is what lets ONE counter serve both screens instead of
 * a browser-side copy that drifts. Re-exported rather than redefined so every existing
 * `import { serviceYearsAt } from '@/core/leave'` — core/read.ts, core/analytics.ts, the entitlement engine
 * below, and four test files — keeps working against the SAME function identity. See lib/person-vocabulary.ts
 * for the same move, made for the same reason.
 */
export { serviceYearsAt, completedYearsAt };

/**
 * Length of service between `hiredOn` and `asOf` broken into whole years + residual whole months. Pure +
 * UTC-correct calendar math, consistent with serviceYearsAt (its `.years` equals serviceYearsAt for the
 * same inputs). A future `asOf` before `hiredOn` clamps to { years: 0, months: 0 }. Display-only; drives no
 * entitlement.
 *
 * It USED to render the "XX Years XX Months" figures on the Employment tab (feedback 24c4d02e); 4ea70bb7
 * repointed those at the day-precise serviceYearsMonthsDaysAt below, so nothing in app/ calls this any
 * more. It is kept on purpose, not left behind: it is the whole-month reference the day-precise function is
 * pinned against (test/personnel-year-of-service.test.ts asserts .years/.months are equal for the same
 * inputs, over serviceYearsAt's own equality with .years). That chain is what keeps a service figure on
 * screen and a leave service band computed from the same dates in agreement. Deleting it would remove the
 * only thing that checks the arithmetic they share.
 */
export const serviceYearsMonthsAt = (
  hiredOn: string,
  asOf: string,
): { years: number; months: number } => {
  const h = new Date(`${hiredOn}T00:00:00Z`);
  const a = new Date(`${asOf}T00:00:00Z`);
  let months =
    (a.getUTCFullYear() - h.getUTCFullYear()) * 12 + (a.getUTCMonth() - h.getUTCMonth());
  if (a.getUTCDate() < h.getUTCDate()) months -= 1;
  months = Math.max(0, months);
  return { years: Math.floor(months / 12), months: months % 12 };
};

/**
 * Length of service between `hiredOn` and `asOf` to full day precision — every service figure the Personnel
 * profile shows: "Year of Service" on the summary card (feedback cc681bd5) and, since 4ea70bb7, the
 * Employment tab's Group Service and Current Company Service (each from its OWN date — this function is
 * called once per date, it does not know which is which). Same UTC whole-month math as serviceYearsMonthsAt
 * (its `.years`/`.months` ALWAYS equal serviceYearsMonthsAt for the same inputs — this only appends the
 * residual-day tail), so the card figure can never disagree with the leave service bands. Day borrowing:
 * when asOf's day-of-month is below hiredOn's, one month is borrowed and the residual days count from the
 * anchor — hiredOn advanced by the whole-month total, its day-of-month clamped to the anchor month's
 * length (31 Jan + 1 month anchors at 28/29 Feb, so 31-Jan → 1-Mar = 1 Month 1 Day; a 29-Feb hire anchors
 * at 28-Feb in common years). An `asOf` before `hiredOn` clamps to all zeros. Display-only; drives no
 * entitlement — the leave service bands read serviceYearsAt, and this function's `.years` equals it.
 */
export const serviceYearsMonthsDaysAt = (
  hiredOn: string,
  asOf: string,
): { years: number; months: number; days: number } => {
  const h = new Date(`${hiredOn}T00:00:00Z`);
  const a = new Date(`${asOf}T00:00:00Z`);
  if (a.getTime() < h.getTime()) return { years: 0, months: 0, days: 0 };
  let months =
    (a.getUTCFullYear() - h.getUTCFullYear()) * 12 + (a.getUTCMonth() - h.getUTCMonth());
  if (a.getUTCDate() < h.getUTCDate()) months -= 1;
  months = Math.max(0, months);
  const anchorMonthIndex = h.getUTCMonth() + months;
  const anchorYear = h.getUTCFullYear() + Math.floor(anchorMonthIndex / 12);
  const anchorMonth = anchorMonthIndex % 12;
  // Day 0 of month N+1 is the last day of month N — the clamp target for month-end hires.
  const daysInAnchorMonth = new Date(Date.UTC(anchorYear, anchorMonth + 1, 0)).getUTCDate();
  const anchor = Date.UTC(anchorYear, anchorMonth, Math.min(h.getUTCDate(), daysInAnchorMonth));
  const days = Math.round((a.getTime() - anchor) / 86_400_000);
  return { years: Math.floor(months / 12), months: months % 12, days };
};

/**
 * 54667f1a — what "may this type earn over the year, and does it" is asked of (lib/leave-earning.ts), as a select shape. Spread
 * beside `leaveTypeRuleColumns`, which holds the earning method itself. A select without it does not compile where the question
 * is asked.
 */
export const leaveEarningColumns = {
  role: leaveType.role,
  code: leaveType.code,
  yearCycleOverride: leaveType.yearCycleOverride,
  entitlementType: leaveType.entitlementType,
  followReplacementCredit: leaveType.followReplacementCredit,
  balanceSourceTypeId: leaveType.balanceSourceTypeId,
  earningChangedAt: leaveType.earningChangedAt,
} as const;

/**
 * Feedback 9816a5ad step 2 — the ten type-level rule columns as a drizzle select shape.
 *
 * ONE definition, spread into every repointed `select({...})`, so no call site can read a different
 * subset of the rules than another. That matters more than it looks: the granting engines (the hire
 * grant, openLeaveYear, accrueEarnedLeave) and the projection kernel (projectExpectedEntitlement, via
 * the three reproject entry points) must agree to the DAY, or a reproject compares its own projection
 * against a ledger the grant engine wrote under a different rule and posts a permanent oscillating
 * delta. That failure mode is already documented inline at the rounding call sites; a hand-copied
 * column list at eight sites is exactly how it would come back.
 */
export const leaveTypeRuleColumns = {
  accrualMethod: leaveType.accrualMethod,
  // bc36c768 (0375): the fourteenth column — which day of the month Monthly Accrual credits on. Here for
  // the reason the header gives: an accrual day the accrual engine honours but the projection kernel does
  // not is, precisely, the permanent oscillating delta this map exists to prevent (on the 10th with a
  // credit day of 15, one side counts N-1 periods and the other counts N, on every profile edit forever).
  accrualDay: leaveType.accrualDay,
  // bc36c768 (0375/0376): the fifteenth column — THE NOT-CONFIGURED MARKER. It is in this map so it rides
  // every existing select and each gate can read it off the type row it already has; without it the hire
  // grant at core/org.ts has nothing to read. It is deliberately NOT in `hasAnyLeaveTypeRule` and NOT in
  // `applyLeaveTypeRules` — a column may be in the select map without being in the engagement test, and
  // for this one that gap is the whole design (see the note on hasAnyLeaveTypeRule).
  accrualUnconfigured: leaveType.accrualUnconfigured,
  carryForwardMax: leaveType.carryForwardMax,
  // 7cd914b1 — the twelfth rule column. It belongs HERE and only here for the reason in the header: eight
  // hand-copied column lists is how the grant engine and the projection kernel come to read different rules.
  carryForwardPercent: leaveType.carryForwardPercent,
  carryForwardEnabled: leaveType.carryForwardEnabled,
  carryForwardExpiryMode: leaveType.carryForwardExpiryMode,
  carryForwardExpiryMonths: leaveType.carryForwardExpiryMonths,
  carryForwardExpiryMonth: leaveType.carryForwardExpiryMonth,
  carryForwardExpiryDay: leaveType.carryForwardExpiryDay,
  carryForwardIncludeEarned: leaveType.carryForwardIncludeEarned,
  roundingMethod: leaveType.roundingMethod,
  // 9f5164d8 (0335): the eleventh column. Added HERE rather than at any call site for exactly the reason
  // the header gives — a rounding threshold read by the grant engine but not by the projection kernel
  // would post a permanent oscillating delta on every reproject.
  roundingThreshold: leaveType.roundingThreshold,
  // 8fec719e (0358): the thirteenth column, the custom rounding table. Added HERE for the reason the
  // header gives and 7cd914b1 proved twice: a band table the grant engine reads but the projection kernel
  // does not would make every reproject post a permanent oscillating delta against a ledger written under
  // a rule the kernel cannot see.
  roundingBands: leaveType.roundingBands,
  // a76bbe93 (migration 9640): the Entitlement rounding trio (845903a3, 0475). It was kept OUT of this map
  // while it only shaped a displayed figure. It now rounds the days credited for leave given up front, so it
  // belongs here for the reason the header gives: the hire grant, the year-open and the projection kernel
  // must read the identical rule or every reproject posts a permanent oscillating delta. See
  // `creditRoundingFor` for which rule rounds which figure.
  entitlementRoundingMethod: leaveType.entitlementRoundingMethod,
  entitlementRoundingThreshold: leaveType.entitlementRoundingThreshold,
  entitlementRoundingBands: leaveType.entitlementRoundingBands,
  // a32e894e Stage 2 (migration 10370): the carry forward switch. In this map so every carry reader (openLeaveYear,
  // the earned cycle boundary, the expiry sweep, the breakdown and the Carry Forward report) reads it off the type row
  // it already selects; `carryPolicyForOpening` is the one place it is acted on. Not a rule: see LeaveTypeRules.
  carryByTableFromYear: leaveType.carryByTableFromYear,
  maxBalanceDays: leaveType.maxBalanceDays,
  // 80f9d462 (migration 11170): who gets only a part of the year's leave, and since when. Here for the reason the header
  // gives: the hire grant, the year opening and the projection must follow the same rule. Not a rule of the overlay either.
  prorationRules: leaveProrationRulesSql,
} as const;

/**
 * An employment a leave sweep could NOT compute, and why (ADR-0077 slice 6).
 *
 * Every one of these loops used to say `if (!pack) continue` — the employee was skipped and NOBODY was
 * told. `createCompany`'s own comment names the consequence: "LEAVE fails SILENT — the engines
 * `continue` past a packless employee and the holiday resolver yields an empty calendar, so the employee
 * accrues nothing and nobody is told."
 *
 * The skip itself is correct and stays: statutory entitlement cannot be computed without a jurisdiction,
 * and inventing one would be worse. What changes is that it is REPORTED. A sweep does not throw, because
 * one packless employee must not abort accrual for everyone else — `requirePackFor` is the right shape
 * for a single operation and the wrong shape for a batch.
 *
 * Unreachable today (every company is MY and the pack resolves), and deliberately landed BEFORE slice 6's
 * non-statutory tier makes it reachable: introducing companies without packs while this still failed
 * silently would manufacture zero-accrual employees nobody could see.
 */
export type PackBlockedEmployment = {
  employmentId: string;
  country: string | null;
  reason: 'country_pack_inactive';
};

/**
 * 93249794 — WHAT THIS SWEEP DECIDED ABOUT ONE (employment, leave type) PAIR.
 *
 * ⚠️ EVERY VALUE HERE IS A LABEL ON A BRANCH THAT ALREADY EXISTED. Not one of them changes what the sweep
 * does, and that is the entire design: a preview (Generate Entitlement had one as a step until 470dbc9d) is a
 * DRY RUN OF THIS FUNCTION, so its verdict for an employee is — by construction, not by agreement — the
 * verdict the real run will reach. The plan's own words: "build it as a DRY RUN over the same resolver the
 * real run uses, not a separate list of checks. Anything else drifts."
 *
 * That is why there is no `validateLeaveGeneration` anywhere in this codebase. A second function asking
 * "would this employee get days?" is a second definition of entitlement, which the item's build notes name
 * as "the single worst outcome available here". The outcomes below are read off the ONE pass.
 *
 * The reporter's requested validation list maps onto them honestly, and where it does not, the mapping is
 * stated rather than faked:
 *   • "Missing Service Based Entitlement" / "Missing Leave Balance" / "Missing required Leave Type
 *     configuration" ⇒ `no_entitlement` — the composition (`entitledDays`) resolved 0 days or less.
 *   • "Missing Earning Method"                             ⇒ `unconfigured_method` (bc36c768's marker).
 *   • "Duplicate entitlement records"                      ⇒ `already_open` (the idempotency marker row).
 *   • "Invalid employee configuration"                     ⇒ `pack_blocked` (no active country pack).
 *   • "Missing Company assignment" is not reachable: `employment.company_id` is NOT NULL and the sweep
 *     INNER JOINs company, so an employment without one is not a row this loop can see.
 *   • "Missing Leave Year Type" is not an error for THIS sweep: openLeaveYear is calendar-anchored by
 *     definition (it grants at 1 January), so a company's leave_cycle cannot make it fail.
 *   • "Missing Grade" is not an error either — `resolveGradePolicy` accepts a null grade and matches the
 *     company/default rows. Reporting it as a failure would tell HR to fix something that is not broken.
 */
export type LeaveYearGrantOutcome =
  /** An accrual row was (or would be) written for this pair, at `days`. */
  | 'granted'
  /** bc36c768: the type carries the not-configured marker, so the grant is forced to 0. The marker row is
   *  still written — carry-forward and expiry depend on it. `granted` counts it, exactly as before. */
  | 'unconfigured_method'
  /** This pair already has an accrual row somewhere in this leave year — a re-run, not a duplicate.
   *  Counted in `skipped`. r193 re-keyed this from "a row dated exactly 1 January"; see
   *  `yearOpenMarkerCond`. */
  | 'already_open'
  /** ADR-0069: an active frozen encashment snapshot locks the balance. Counted in `skipped`. */
  | 'frozen'
  /** ADR-0040: an earned method accrues through the year via accrueEarnedLeave, not this lump grant. */
  | 'earned_method'
  /** The composition resolved 0 days or fewer, so nothing is owed and no row is written. */
  | 'no_entitlement'
  /** ADR-0077 slice 6: the company's country pack is not active, so nothing can be computed. */
  | 'pack_blocked'
  /**
   * 508d3acd — the leave type's own "Who is eligible" conditions exclude this employee, so nothing is
   * granted. Identity only (gender / marital status / organisation assignment): a type they may not have
   * AT ALL. Minimum service and probation are deliberately NOT part of this verdict — they govern when
   * somebody may TAKE leave, and applying them here would skip every new joiner at the year boundary.
   *
   * Counted in `skipped`, and it is the verdict the reporter will see most: their Maternity Leave is
   * configured for female and married employees, and a run before this gate existed credited it to all
   * 79 employments — 6,566 days of it to 67 people the gender rule excludes.
   */
  | 'not_eligible'
  /** b3a88b4c: the type follows Replacement Credit, so only an approved credit gives its days. Counted in `skipped`. */
  | 'follows_replacement_credit'
  /** ea12f4c1: the type is No Balance, so it gives no days to anybody. Counted in `skipped`. */
  | 'no_balance';

/** One line of the per-employee generation log — the same row the preview shows and the CSV downloads. */
export type LeaveYearGrantRow = {
  employmentId: string;
  leaveTypeId: string;
  outcome: LeaveYearGrantOutcome;
  /** The accrual days posted (or that would be posted). 0 on every non-granting outcome. */
  days: number;
  /** Carry brought into the new year after the cap and the max-balance clamp. */
  carry: number;
  /** Prior-year balance above the carry allowance, forfeited at the boundary. */
  forfeit: number;
  /** fa3f4ccb: advisory only — the resolved figure is under the statutory minimum for the type. */
  belowStatutoryFloor: boolean;
  /**
   * r299 (3de1453a), 54667f1a — true only on an `earned_method` line whose stored method is NOT IN USE
   * (`earningNotInUse`, lib/leave-earning.ts): a STRANDED earned method, on a type that is not Annual Leave. The branch
   * is the same one — the year-open skips an earned method either way — but the two are opposite facts for the operator.
   * On a type that earns the days come from the credit run; on this one nothing adds them until HR chooses a method.
   * So the SCREEN'S LABEL branches on this, decided here beside the engine's own predicates. (The name is from r299, when
   * no other type could earn; it is part of stored previews and of two tool contracts, so it stays.)
   *
   * ⚠️ NOT A NEW OUTCOME. The engine branch has not changed, so `outcome` keeps its value. A Generate Entitlement run keeps such a
   * line as `unconfigured_method` (fed8129b, `storedOutcome` in lib/leave-generation-results.ts); one logged before that has
   * `earned_method`, and is read by the settings of the day it is looked at.
   */
  earnedMethodNotAnnualLeave: boolean;
  /**
   * 9e2b2778 — WHICH `no_entitlement` IT WAS, read off the same branch that decided it. Present only on a
   * `no_entitlement` line:
   *   'no_band'           the composition itself resolved 0 days: no entitlement band (or floor) covers this
   *                       employee's years of service on this leave type.
   *   'prorated_to_zero'  the full-year figure was above 0, but this employee's part of the year
   *                       (`leaveYearShare`: joined or leaves during the year; or `hireYearGrantDays`) came to 0.
   * ⚠️ Same contract as `earnedMethodNotAnnualLeave`: NOT a new outcome. It lets the screen say what is missing, and a run
   * keeps 'prorated_to_zero' as the outcome of the line.
   */
  noEntitlementDetail?: 'no_band' | 'prorated_to_zero';
  /**
   * 470dbc9d — WHAT STANDS BEHIND 'no_band', from the same resolver and the same day: no table, or which table and why it gives
   * nothing. Present only beside that detail. A label for HR, like the ones above: no branch reads it. A run keeps it with the line.
   */
  noEntitlementReason?: GenerationReasonDetail;
  /**
   * a4c7243d stage 3 — THE WORKING BEHIND THIS LINE, as this pass resolved it. Present only on a DRY RUN
   * (Generate Entitlement's preview) and only on lines that reached the composition (granted, unconfigured,
   * no_entitlement, earned_method). Display only, NOT stored: the run item, the downloadable log, the event and
   * the background job's staged rows never carry it (a real run never builds it).
   */
  figures?: LeaveYearGrantFigures;
  /**
   * 790f6fbc — the entitlement this pair already holds for the leave year, before this run: its accruals and automatic
   * recalculations dated inside the year (`entitlementGrantedRowCond`). DRY RUN ONLY, display only, NOT stored.
   */
  heldForYear?: number;
};

/**
 * a4c7243d stage 3 — one line's figures, each the value the engine itself used a few lines above where it is
 * built (`leaveYearGrantFigures`). Nothing here is re-derived for the screen. null ⇒ the engine did not reach
 * that step for this line (for example an earned line, whose balance is worked out by the earned accrual).
 */
export type LeaveYearGrantFigures = {
  /** The winning entitlement table's name, or null when no table answered for this employee. */
  entitlementTable: string | null;
  /** Completed years of service at the date this pair's leave year starts (the tier is chosen with it). */
  serviceYears: number;
  /** The tier (service band) that matched, or null (no band covers these years). */
  tier: { fromYears: number; toYears: number | null } | null;
  /** The full-year entitlement the tier gives (before any first-year proration). */
  annualEntitlement: number;
  /** Days in service inside this leave year, from the pair's grant start to the year end or last day. */
  eligibleServiceDays: number;
  /** Earned to date (the earned accrual's own figure); set by core/leave-generation.ts, never here. */
  earnedToDate?: number | null;
  /** The carry forward allowance in days (0 = carry off), and its percentage where the type carries one. */
  carryForwardDays: number | null;
  carryForwardPercent: number | null;
  /** What actually carries in, after the allowance and the maximum balance. */
  actualCarryForward: number | null;
  maximumBalance: number | null;
  /** The balance held before this opening. */
  existingBalance: number | null;
  /** This year's entitlement after first-year proration and rounding, before the maximum balance. */
  calculatedEntitlement: number | null;
  /** The balance after this opening: existing − forfeit + the grant posted. */
  finalBalance: number | null;
  warnings: LeaveYearGrantWarning[];
};

export type LeaveYearGrantWarning =
  | 'below_statutory_floor'
  | 'carry_forfeited'
  | 'max_balance_capped_carry'
  | 'max_balance_capped_grant'
  | 'prorated_first_year'
  | 'leave_benefit_date';

export type OpenLeaveYearResult = {
  granted: number;
  skipped: number;
  forfeits: number;
  packBlocked: PackBlockedEmployment[];
  /** 93249794 — the per-pair log, accumulated in the SAME pass that writes. See LeaveYearGrantOutcome. */
  rows: LeaveYearGrantRow[];
};

/**
 * r193 — THE ONE DEFINITION OF "WHEN DOES THIS LEAVE YEAR START FOR THIS EMPLOYMENT AND THIS TYPE".
 *
 * Two faults in `openLeaveYear` have the same shape, so they get one answer rather than two:
 *
 *   FAULT 1  the entitlement table itself was not in force on 1 January — it was written in August.
 *   FAULT 2  the EMPLOYEE was not there on 1 January — they joined in March.
 *
 * In both cases 1 January is a date at which the grant has no meaning, and in both cases the honest start
 * is the LATER date: the year opens for this pair when BOTH the table and the person exist. Hence
 *
 *     effectiveGrantStart = max(yearStart, templateStart, hiredOn)
 *
 * and everything about the answer is then dated at that one instant — which template version is in force,
 * which eligibility rule is, which department the employee sat in, and how many completed years of service
 * they had. That is the same "one date for every part of the answer" discipline `buildTemplateEntitlementResolver`
 * already documents; r193 only moves the date off a constant.
 *
 * `templateStart` is null for a type with no entitlement table (the statutory standing types), which
 * simply drops out of the max — an employee hired before the year still starts at 1 January, exactly as
 * they always did. Pure, exported and unit-tested: the date arithmetic is the whole change, and a helper
 * nobody can call is a helper nobody can pin.
 */
export function effectiveGrantStart(
  yearStart: string,
  templateStart: string | null | undefined,
  hiredOn: string,
): string {
  let out = yearStart;
  if (templateStart != null && templateStart > out) out = templateStart;
  if (hiredOn > out) out = hiredOn;
  return out;
}

/**
 * r193 — THE YEAR-OPEN IDEMPOTENCY MARKER, AS ONE PREDICATE TWO ENGINES SHARE.
 *
 * ⚠️ THIS IS THE MOST DANGEROUS LINE IN THE WHOLE CHANGE, so it is stated once and imported, never
 * re-typed. Until r193 the marker was `entryType = 'accrual' AND effective_on = <year>-01-01`, which was
 * exact only because the grant was ALWAYS written on 1 January. `effectiveGrantStart` above moves that
 * date to the table's start or the employee's join date — and a marker still looking for a 1-January row
 * WOULD NOT MATCH THE ROW THE PREVIOUS RUN WROTE. Pressing Generate Entitlement twice would then grant the
 * same year twice, with no error and no way to tell from the screen which figure was right.
 *
 * So the key is now (employment, leave type, LEAVE YEAR): any accrual-class row dated inside the year.
 * That is strictly WIDER than the old key, which is the safe direction — the old 1-January rows on
 * production are inside the year and still match, so nothing already granted is re-granted.
 *
 * IT DELIBERATELY ALSO MATCHES THE HIRE GRANT (core/org.ts posts `accrual` at the join date). A March
 * joiner whose hire grant already ran must NOT be granted a second time by a year-open that now reaches
 * them — under the old key the hire row was invisible and fault 2's fix would have double-granted every
 * joiner the moment it shipped. Reading the hire grant AS the year-open marker for that employee's first
 * year is what makes fault 2 safe, and it is why this predicate does not filter on `reason`.
 *
 * TWO CONSUMERS, and they must agree: `openLeaveYear` (do not grant twice) and `expireCarriedLeave` (only
 * sweep a year that was actually opened — see its own note). If they disagree, carried leave silently
 * stops expiring in exactly the tenants this change unblocks.
 */
function yearOpenMarkerCond(yearStart: string, yearEnd: string) {
  return and(
    eq(leaveLedger.entryType, 'accrual'),
    gte(leaveLedger.effectiveOn, yearStart),
    lte(leaveLedger.effectiveOn, yearEnd),
  );
}

/**
 * Post a leave year's entitlement for every eligible employment: grant, cap the carry-forward and forfeit
 * the excess. Idempotent on its own `openedSet`, which is read from the LEDGER rather than from any
 * configuration table — so a second run grants nothing twice.
 *
 * 93249794 ADDED THREE OPTIONAL PARAMETERS AND NO NEW ARITHMETIC. They are the same three the Run Earned
 * Accrual button's scope+preview (2c7c6385) added to `accrueEarnedLeave`, in the same shape and for the
 * same reason — a preview that does not share the commit's pass is a preview that can lie:
 *
 *   • `leaveTypeIds`   — narrow WHICH types this run grants. Applied AFTER the "which types this sweep
 *                        grants" set is computed, so it can only ever narrow that set, never widen it.
 *   • `employmentIds`  — narrow WHO it reaches. Resolved by the CALLER through
 *                        `resolveOrgCriteriaTargets` (core/org-criteria.ts) — this function deliberately
 *                        knows nothing about criteria, because "who does this apply to" already has one
 *                        answer in this codebase and a second one here would be the duplicate-maintenance
 *                        defect item 6e9a126e exists to remove.
 *   • `dryRun`         — compute everything, write NOTHING (no ledger rows, no event). The returned
 *                        counters and `rows` are exactly what a real run would produce.
 *
 * ABSENT ⇒ NO RESTRICTION ON THAT AXIS, so the bare `openLeaveYear(s, { year })` call is byte-identical to
 * what it was before this item.
 */
export async function openLeaveYear(
  ctx: SessionContext,
  p: {
    year: number;
    leaveTypeIds?: string[];
    employmentIds?: string[];
    dryRun?: boolean;
    /** a90db304 — the Generate Entitlement run these rows are written for, kept on each of them. It decides nothing. */
    generationRunId?: string;
    /** dea9ee30 — a DRY RUN that asks who has something due. It answers for an employee under review too, whom the caller then
     *  leaves out of the real run, which still refuses them. Ignored without `dryRun`. */
    prePass?: boolean;
  },
  run?: LeaveCohortStepRun,
): Promise<OpenLeaveYearResult> {
  const scopeTypeIds = (p.leaveTypeIds ?? []).filter(Boolean);
  const scopeEmpIds = (p.employmentIds ?? []).filter(Boolean);
  const dryRun = p.dryRun === true;
  const generationRunId = p.generationRunId ?? null;
  p = { ...p, leaveTypeIds: p.leaveTypeIds?.slice(), employmentIds: p.employmentIds?.slice() };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  const snapshot = dryRun && !run?.tx;
  return withLeaveTx(ctx, run?.tx, async (tx): Promise<OpenLeaveYearResult> => {
    await lockLeaveCohortDependenciesTx(tx, ctx, { employmentIds: scopeEmpIds.length ? scopeEmpIds : undefined }, !dryRun, snapshot);
    const yearStart = `${p.year}-01-01`;
    if (!(dryRun && p.prePass)) await assertInformationLeavePeriodTx(tx,yearStart,{employmentIds:scopeEmpIds.length?scopeEmpIds:undefined});
    // r193 — the leave year is a WINDOW now, not the instant at its left edge. See `effectiveGrantStart`.
    const yearEnd = `${p.year}-12-31`;

    // WHICH TYPES THIS SWEEP GRANTS — items 783bf55a and baea8e5b.
    //
    // This used to be `code IN STANDING_LEAVE_CODES` and nothing else, so ANNUAL, SICK and
    // HOSPITALIZATION were the only leave types a year-open could ever grant. Any other type was
    // never visited, which meant an administrator could configure a Service-Based Entitlement or a
    // grade policy on (say) Caregiver Leave, watch it save successfully, and never see a day of it
    // reach an employee. Worse, once someone took that leave the ledger had no grant to draw down,
    // so the balance went BELOW zero — the negative Medical / Hospitalisation / Special figures
    // reported on My Leave.
    //
    // The allowlist itself was not wrong, only the question it asked. ADR-0066 keeps FESTIVE and
    // one-off grant types out of the accrual / carry-cap / forfeit engines on purpose (see
    // grantAdHocLeave's header), and that must not change. But "is this code one of three hardcoded
    // strings" is not the same question as "did an administrator configure entitlement days for
    // this type", and it is the second one that decides whether a year-open owes the employee days.
    //
    // So the set is now: the statutory standing types, PLUS any non-archived type that carries a
    // real configuration — since 6e9a126e release three, an entitlement_template version in force at the
    // year boundary, and nothing else. A festive type has none, so it is still untouched here and still
    // escapes carry-cap and forfeit exactly as ADR-0066 intends.
    //
    // Nothing downstream needed widening to match: the statutory floor returns 0 for an unrecognised
    // code (localization/my/leave.ts entitlement default), the carry cap is already ANNUAL-only so a
    // newly-granted custom type resets each year rather than accruing a carry it has no rule for,
    // and earned-method types still divert to accrueEarnedLeave. A type configured at 0 days is
    // skipped by the existing `days <= 0` guard, so this widens what CAN be granted without granting
    // anything that was not configured.
    const allTypes = await tx
      // 9816a5ad step 2: the type's own rules ride along with the type row that is already being read —
      // no extra round-trip, and the rules are in scope wherever `t` is.
      // r193: `yearCycleOverride` rides along too — the sweep now reaches employments hired during the
      // year and `hireYearGrantDays` needs it to spot an a2c ANNUAL type. It is deliberately NOT added to
      // `leaveTypeRuleColumns`: that map is the ENGINE RULES contract and the cycle override is not one.
      .select({
        id: leaveType.id,
        // r299 (3de1453a), 54667f1a — read so the `earned_method` line can say whether a run adds the days, and which
        // types moved to leave given up front this year (`toppedUp` below).
        ...leaveEarningColumns,
        // 508d3acd — WHO THE TYPE IS FOR. Read here so the grant loop can refuse a pair the type's own
        // "Who is eligible" conditions exclude. Until 783bf55a/baea8e5b this sweep only ever granted the
        // three standing codes, none of which carries an identity condition; widening it to every type
        // is what made this reachable, and it went unnoticed because the conditions were being honoured
        // everywhere else — the submit guard, the apply menu and the balance read all consult them.
        eligibility: leaveType.eligibility,
        ...leaveTypeRuleColumns,
      })
      .from(leaveType)
      .where(isNull(leaveType.archivedAt));
    // 6e9a126e — THE ONLY LIMB LEFT. "Did an administrator configure entitlement days for this type" had
    // three true answers (an active grade policy at the year boundary, a benefit-scheme entitlement, or an
    // entitlement_template version in force); release three removed the first two with the tables behind
    // them. Without this limb, a type configured through the new layer is never visited by a year-open —
    // HR writes a table, watches it save, and never sees a day of it reach an employee, which is verbatim
    // the defect 783bf55a / baea8e5b were raised for.
    //
    // ⚠️ r193 FAULT 1 — THIS LINE WAS `leaveTypeIdsWithTemplatesAt(tx, yearStart)`. It asked "which tables
    // were in force ON 1 JANUARY", so a tenant who built their entitlement tables in August had none of
    // them counted and every type configured ONLY that way was never visited by a year-open. On the
    // reporting account that is the eight custom leave types (Compassionate, Marriage, Study, Examination,
    // …), each with tables dated 2026-08-01 and each granted nothing all year. The question is a WINDOW:
    // which types have a table in force at any point in this leave year, and from when. See
    // `templateStartsWithinWindow`.
    //
    // BE PRECISE ABOUT WHAT THIS DID *NOT* CAUSE, because the round's plan overstated it and a wrong story
    // here invites the wrong fix next time. The union with `standing` below means ANNUAL, SICK and
    // HOSPITALIZATION are ALWAYS in `types` whatever this reader returns — they were visited every run.
    // They granted nothing for their own reasons: ANNUAL is an earned method (accrueEarnedLeave's
    // business, not this sweep's), and SICK and HOSPITALIZATION were stopped by the eligibility
    // short-circuit fault 3 fixes. "The type list filtered to nothing" was never true.
    const templateStarts = await templateStartsWithinWindow(tx, {
      windowStart: yearStart,
      windowEnd: yearEnd,
    });
    // Filtered in memory rather than as a SQL subquery: leave_type is a small per-tenant table, and
    // an empty configured set is a normal state that several drizzle `inArray` forms handle badly.
    const configuredIds = new Set(templateStarts.keys());
    const standing = new Set<string>([...STANDING_LEAVE_CODES]);
    // 93249794 — the Leave Type scope is applied HERE, on top of the set above, and never in place of it.
    // A type the sweep would not have granted anyway does not become grantable by being picked on a form;
    // the wizard can only ever ask for LESS than the unscoped run. Empty ⇒ every type this sweep grants.
    // b3a88b4c — a Replacement Leave type that follows Replacement Credit has no leave year to open either: its days come
    // per credit. A table HR ended this year is still inside the window above, so the type is taken out by name, and the
    // preview says why wherever the type would have been visited or was picked on the form.
    // ea12f4c1 — nor has a No Balance type, whatever tables it kept from before: it is taken out and named the same way.
    const following = await followingLeaveTypeIdsTx(tx, ctx, allTypes);
    const givesNoDays = (t: (typeof allTypes)[number]) => following.has(t.id) || leaveTypeHasNoBalance(t);
    const skippedTypes = allTypes.filter(
      (t) => givesNoDays(t) && (scopeTypeIds.length === 0 ? configuredIds.has(t.id) : scopeTypeIds.includes(t.id)),
    );
    const types = allTypes.filter(
      (t) =>
        !givesNoDays(t) &&
        // 2e1666ba Part 3 — an Event / Lifetime Quota type has no leave year to open: its days come per event.
        t.yearCycleOverride !== EVENT_CYCLE_OVERRIDE &&
        (standing.has(t.code) || configuredIds.has(t.id)) &&
        (scopeTypeIds.length === 0 || scopeTypeIds.includes(t.id)),
    );
    const emps = await tx
      .select({
        employmentId: employment.id,
        hiredOn: employment.hiredOn,
        // r193: a first-year LEAVER's up-front a2c figure is capped at their last day of service
        // (adcdf215). The sweep never saw a first-year employment before, so it never needed this.
        terminatedOn: employment.terminatedOn,
        ...leaveEmploymentEndColumns(),
        country: company.country,
        companyCycle: company.leaveCycle,
        gradeId: employment.gradeId,
        companyId: employment.companyId,
        // 508d3acd — the facts the IDENTITY gate reads. Joined here rather than fetched per pair: the
        // sweep already walks every (employment, type) pair, and a second query per pair would be the
        // same question asked N times. `person` is joined for gender and marital status; the eight
        // organisation-assignment keys already live on `employment`.
        gender: person.gender,
        marital: person.maritalStatus,
        orgDivision: employment.orgDivision,
        orgBranch: employment.orgBranch,
        orgRegion: employment.orgRegion,
        orgLine: employment.orgLine,
        orgSection: employment.orgSection,
        orgTeam: employment.orgTeam,
        orgBase: employment.orgBase,
        employmentCategory: employment.employmentCategory,
      })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .innerJoin(person, eq(person.id, employment.personId))
      .where(
        and(
          // ⚠️ r193 FAULT 2 — THIS WAS `lt(employment.hiredOn, yearStart)`, STRICTLY BEFORE THE YEAR.
          // On the reporting account 18 of 40 active employments joined during 2026 and were skipped
          // before any entitlement question was asked — verbatim the reporter's "people who joined this
          // year get nothing". A mid-year joiner is a member of this leave year; `effectiveGrantStart`
          // below starts their grant at their JOIN DATE rather than pretending they were here in January,
          // and `yearOpenMarkerCond` reads their hire grant as this year's marker so the two engines
          // cannot both pay them. Anyone hired after the year ends is still not in it.
          lte(employment.hiredOn, yearEnd),
          or(isNull(employment.terminatedOn), gte(employment.terminatedOn, yearStart)),
          // 93249794 — the employee scope, already resolved by the caller through
          // resolveOrgCriteriaTargets. A RESTRICTION, never a widening: an employment that is not active
          // at the year boundary is still excluded by the two conditions above, whatever the form asked
          // for. Empty ⇒ every eligible employment (the pre-existing unscoped sweep).
          scopeEmpIds.length ? inArray(employment.id, scopeEmpIds) : undefined,
        ),
      );
    const rows: LeaveYearGrantRow[] = skippedTypes.flatMap((t) =>
      emps.map((e) => logRow(e.employmentId, t.id, following.has(t.id) ? 'follows_replacement_credit' : 'no_balance')),
    );
    if (types.length === 0 || emps.length === 0) {
      return { granted: 0, skipped: rows.length, forfeits: 0, packBlocked: [], rows };
    }
    const empIds = emps.map((e) => e.employmentId);
    const typeIds = types.map((t) => t.id);

    // ⚠️ r193 — THE IDEMPOTENCY KEY. It used to be `effectiveOn = yearStart`; it is now the whole leave
    // year, because the grant is no longer always written on 1 January. Read `yearOpenMarkerCond`'s header
    // before touching this: a marker that misses the row the last run wrote double-grants entitlement.
    const already = await tx
      .select({ employmentId: leaveLedger.employmentId, leaveTypeId: leaveLedger.leaveTypeId })
      .from(leaveLedger)
      .where(
        and(
          inArray(leaveLedger.employmentId, empIds),
          inArray(leaveLedger.leaveTypeId, typeIds),
          yearOpenMarkerCond(yearStart, yearEnd),
        ),
      );
    const openedSet = new Set(already.map((r) => `${r.employmentId}|${r.leaveTypeId}`));
    // 54667f1a — a type HR moved from earning over the year to leave given up front DURING this year: the days earned so far
    // count, and the rest of the year's days is what this run adds. Not Annual Leave, which keeps its own rule (already open).
    const movedUpFrontOn = new Map(
      types.flatMap((t) => {
        const on = t.earningChangedAt && !isEarnedAccrualType(t) && !isEarnedMethod(t.accrualMethod) && !isAccrualUnconfigured(t) ? todayInKualaLumpur(t.earningChangedAt) : null;
        return on && on >= yearStart && on <= yearEnd ? [[t.id, on] as const] : [];
      }),
    );

    // ADR-0069: skip any (employment, leave type) with an ACTIVE frozen encashment snapshot — the balance
    // is locked, so this sweep must not touch it. The DB trigger would reject the write anyway; skipping
    // here avoids aborting the whole batch on one frozen employee.
    const frozenSet = await frozenSnapshotKeySet(tx, empIds, typeIds);

    // 6e9a126e — the entitlement TEMPLATE layer. ONE date dates every part of the answer at the same
    // instant: which template version was in force, which eligibility rule was in force, and which
    // department / position / employment type the employee held THEN. Release three removed the two reads
    // that used to sit here (the grade `leave_policy` rows and the benefit-scheme resolver), so this is
    // the only entitlement read the sweep makes.
    //
    // ⚠️ r193 — THAT DATE IS NO LONGER A CONSTANT. It was `yearStart`, and both faults this round fixes
    // are consequences of that: a table written in August is not in force on 1 January, and a March joiner
    // does not exist on 1 January — `resolveOrgCriteriaTargets` excludes anyone with `hired_on > asOf`, so
    // resolving a joiner at 1 January matches them against no eligibility rule at all and hands them a
    // template band of null however well configured they are. The date is now `effectiveGrantStart` for
    // the pair, and the resolvers are MEMOISED BY DATE so the batching this function depends on survives.
    //
    // HOW MANY RESOLVERS THAT IS, stated honestly because the batched resolver's own header warns against
    // per-employee resolution: one per DISTINCT effective start. In a calendar year that is one per
    // distinct table start date (a handful — the production account has three across eleven leave types)
    // plus one per employee hired AFTER a table start (joiners before it share the table's date). Each is
    // built with only the employments that need it, so the per-rule membership queries narrow with it.
    // 7ee0135e revision 3 — the counting leave benefit dates are read once for the whole run, whatever the number of dates.
    const benefitDates = await leaveBenefitDatesByEmploymentTx(tx, empIds);
    const today = todayInKualaLumpur();
    const resolverByDate = new Map<string, Awaited<ReturnType<typeof buildTemplateEntitlementResolver>>>();
    const templatesAt = async (asOf: string, forEmploymentIds: string[]) => {
      const hit = resolverByDate.get(asOf);
      if (hit) return hit;
      const built = await buildTemplateEntitlementResolver(tx, {
        employmentIds: forEmploymentIds,
        leaveTypeIds: typeIds,
        asOf,
        benefitDates,
      });
      resolverByDate.set(asOf, built);
      return built;
    };
    // Bucketed up front so each resolver is built ONCE with every employment that shares its date, rather
    // than once per employment as the loop happens to reach them. `effectiveGrantStart` is pure, so this
    // pass and the loop below cannot disagree about which date a pair belongs to.
    const empIdsByDate = new Map<string, Set<string>>();
    for (const e of emps) {
      for (const t of types) {
        const d = effectiveGrantStart(yearStart, templateStarts.get(t.id), e.hiredOn);
        const set = empIdsByDate.get(d);
        if (set) set.add(e.employmentId);
        else empIdsByDate.set(d, new Set([e.employmentId]));
      }
    }

    const balances = await tx
      .select({
        employmentId: leaveLedger.employmentId,
        leaveTypeId: leaveLedger.leaveTypeId,
        balance: sql<string>`coalesce(sum(${leaveLedger.days}), 0)`,
      })
      .from(leaveLedger)
      .where(and(inArray(leaveLedger.employmentId, empIds), inArray(leaveLedger.leaveTypeId, typeIds)))
      .groupBy(leaveLedger.employmentId, leaveLedger.leaveTypeId);
    const balanceBy = new Map(balances.map((b) => [`${b.employmentId}|${b.leaveTypeId}`, Number(b.balance)]));

    // 790f6fbc — the preview's "Existing Entitlement": what each pair already holds for this leave year. One statement, on a
    // dry run only; a real run returns none of it, and reads it for the types of `movedUpFrontOn` alone, when there are any.
    const heldTypeIds = dryRun ? typeIds : [...movedUpFrontOn.keys()];
    const heldForYearBy = new Map<string, number>(
      heldTypeIds.length
        ? (
            await tx
              .select({
                employmentId: leaveLedger.employmentId,
                leaveTypeId: leaveLedger.leaveTypeId,
                days: sql<string>`sum(${leaveLedger.days})`,
              })
              .from(leaveLedger)
              .where(
                and(
                  inArray(leaveLedger.employmentId, empIds),
                  inArray(leaveLedger.leaveTypeId, heldTypeIds),
                  entitlementGrantedRowCond(),
                  gte(leaveLedger.effectiveOn, yearStart),
                  lte(leaveLedger.effectiveOn, yearEnd),
                ),
              )
              .groupBy(leaveLedger.employmentId, leaveLedger.leaveTypeId)
          ).map((r) => [`${r.employmentId}|${r.leaveTypeId}`, Number(r.days)] as const)
        : [],
    );

    let granted = 0;
    let skipped = rows.length;
    let forfeits = 0;
    const packBlocked: PackBlockedEmployment[] = [];
    for (const e of emps) {
      const pack = packFor(e.country);
      if (!pack) {
        packBlocked.push({ employmentId: e.employmentId, country: e.country ?? null, reason: 'country_pack_inactive' });
        // 93249794: log it PER TYPE as well, so the preview's per-employee error table can name what the
        // employee is missing for each leave type they were selected for. `packBlocked` above is unchanged
        // — this is an additional record of the same skip, not a second decision about it.
        for (const t of types) rows.push(logRow(e.employmentId, t.id, 'pack_blocked'));
        continue;
      }
      for (const t of types) {
        const key = `${e.employmentId}|${t.id}`;
        // r193 — WHEN THIS LEAVE YEAR STARTS FOR THIS PAIR: the later of 1 January, the date this type's
        // entitlement table starts applying, and the employee's join date. Everything below is dated at
        // THAT instant — the template version, the eligibility rule, the employee's department, their
        // completed years of service, and the ledger rows themselves. `years` used to be hoisted out of
        // this loop against `yearStart`; it cannot be, now that the date varies per type.
        const effectiveOn = effectiveGrantStart(yearStart, templateStarts.get(t.id), e.hiredOn);
        const years = serviceYearsAt(e.hiredOn, effectiveOn);
        // 54667f1a — opened by days earned before the type moved to leave given up front: the rest of the year is still due,
        // except to somebody who had left by then.
        const movedOn = openedSet.has(key) ? movedUpFrontOn.get(t.id) : undefined;
        if (openedSet.has(key) && (!movedOn || (e.terminatedOn != null && e.terminatedOn < movedOn))) {
          skipped += 1;
          rows.push(logRow(e.employmentId, t.id, 'already_open'));
          continue;
        }
        if (frozenSet.has(key)) {
          skipped += 1; // ADR-0069: leave balance frozen for encashment
          rows.push(logRow(e.employmentId, t.id, 'frozen'));
          continue;
        }
        /**
         * 508d3acd — WHO THE TYPE IS FOR, asked before anything is granted.
         *
         * This sweep honoured no identity condition at all. That was harmless while it only granted the
         * three standing codes (783bf55a/baea8e5b widened it to every type), and it stopped being
         * harmless the moment a tenant configured Maternity Leave for female married employees: a single
         * run credited it to every employment on the account.
         *
         * `isProfileEligible`, not `isLeaveEligible`: minimum service and probation say when somebody may
         * TAKE leave, not whose leave it is. Applying them here would refuse a brand-new joiner the
         * Annual Leave grant they are owed — and the year-open runs once, so they would never get it.
         *
         * Dated at `effectiveOn` like every other decision in this loop, though none of the identity
         * criteria is time-varying today; that keeps the pair consistent if one ever becomes so.
         *
         * ─────────────────────────────────────────────────────────────────────────────────────────────
         * ⚠️ 73ddd5a1 (r338) — 'allow' → 'exclude'. THE REPORTER'S DECISION, IN THEIR OWN WORDS:
         *
         *   "If the required information is blank or missing, no leave entitlement should be granted.
         *    The entitlement should only be applied once the relevant employee information has been
         *    updated in the system."
         *
         * They were challenged on this and reaffirmed it, so per the fight-back rule it is recorded here
         * and implemented — do not re-litigate it. The grant path now agrees with the READ gates, which
         * have passed 'exclude' since 508d3acd (`isLeaveEligible`, the balance-card tail, the apply
         * dropdown): a balance that was granted but invisible on the employee's own screens is now simply
         * never granted. That coherence is what the reporter asked for.
         *
         * ⚠️ WHY THIS IS NOT THE 33-PERSON INCIDENT AGAIN. Read the header above `UnknownAttributePolicy`
         * first. 'exclude' was catastrophic BEFORE d272834b because a list holding every picker option was
         * read literally as a restriction. `eligibilityRuleList` now normalises such a list to the empty
         * list, so `fails` takes its "no restriction on this field" exit and the `unknown` policy is NEVER
         * consulted for it. A blank-gender employee therefore keeps every universal-list type and every
         * no-rule type under EITHER policy. That is asserted, as the regression guard for the recorded
         * incident, in test/73ddd5a1-blank-profile-grant-gate.test.ts — do not weaken the universal-list rule.
         *
         * MEASURED BLAST RADIUS (production, 2026-09-25, `select code, eligibility from leave_type where
         * archived_at is null`). Only FOUR live types carry a rule that survives normalisation:
         *   · MTL  gender ["female"]              + maritalStatus ["married"]     → blank gender OR marital
         *   · PTL  gender ["male"]                + maritalStatus ["married"]     → blank gender OR marital
         *   · MRL  maritalStatus ["single"]                                       → blank marital
         *   · CGL  maritalStatus five of six ('other' omitted)                    → blank marital
         * CPL / EXM / GD / STD store universal lists on BOTH fields; AL, EL, MC, HOSPITALIZATION,
         * REPLACEMENT, SP, UPL and NDL have NO eligibility row at all. All twelve are unaffected.
         * ⚠️ NDL (Natural Disaster Leave) has `eligibility IS NULL` on production, so it never reaches this
         * predicate (`if (!elig) return true`). The approved plan said blank-marital would cost "Caregiver
         * AND Natural Disaster Leave"; on today's data it costs CGL only. Corrected here, not repeated.
         * So the one UNINTENDED cost of this flip is Caregiver Leave for the 48-of-76 active employments
         * with no marital status recorded. MTL / PTL / MRL being gated is exactly what was asked for.
         *
         * ⚠️ FORWARD-LOOKING ONLY. "should only be applied once the information has been updated" is about
         * what is GRANTED FROM NOW ON. No existing ledger row is reversed, adjusted or deleted by this
         * change, and none may be: that is the reporter's own separate trigger ("we are not deleting them
         * on a guess"). `scripts/reverse-ineligible-leave-grants.ts` still passes 'allow' deliberately —
         * a sweep that TAKES DAYS AWAY must stay on the safe side of a blank field.
         * ─────────────────────────────────────────────────────────────────────────────────────────────
         */
        if (!isProfileEligible(t.eligibility as LeaveEligibility | null, e, 'exclude')) {
          skipped += 1;
          rows.push(logRow(e.employmentId, t.id, 'not_eligible'));
          continue;
        }
        // Leave Entitlement Rules Engine: `years` (service at year-open) drives band upgrades here, same
        // as the statutory floor's own 2y/5y band upgrades.
        // 9816a5ad step 2: the winning entitlement template's band decides the DAYS; the LEAVE TYPE decides
        // every rule (earning method / carry forward / rounding / maximum balance).
        // ONE shared composition (composeEntitlement) so this can never drift from the recalc kernel.
        // fa3f4ccb: the statutory floor is passed for the below-minimum SIGNAL only — it no longer clamps.
        const templates = await templatesAt(effectiveOn, [...(empIdsByDate.get(effectiveOn) ?? [])]);
        // 7ee0135e revision 3 — the day of this leave year the figure is worked out for: see `split` below.
        const splitOn = today > yearEnd ? yearEnd : today > effectiveOn ? today : effectiveOn;
        const templateBand = templates.gradeBandFor(e.employmentId, t.id, years, splitOn);
        const { days: fullYearDays, belowStatutoryFloor, policy: composedPol } = composeEntitlement({
          floorDays: pack.leave.entitlement(t.code, years),
          templateBand,
          rules: t,
        });
        // a32e894e Stage 2 — the carry into THIS leave year comes from the employee's table once HR has confirmed
        // the leave type for it (`carry_by_table_from_year` <= this year); otherwise `pol` IS `composedPol`, the
        // same object, and everything below is byte-identical. Only the carry fields can differ.
        // 7ee0135e revision 3 — from the table in force on the opening day, which is another one before a leave benefit date.
        const pol = carryPolicyInForceOnOpening(composedPol, templateBand, templates.bandFor(e.employmentId, t.id, years, yearStart), t, yearStart);
        // r193 FAULT 2 — an employment hired DURING this leave year gets the SAME first-year shape the
        // hire grant gives (ANNUAL pro-rated by whole months remaining, a2c ANNUAL its full part-year up
        // front, s.60F types in full). One function, shared — see `hireYearGrantDays`. Anyone hired before
        // the year is untouched by this branch and takes the full-year figure exactly as they always did.
        // 80f9d462 — the part of the year HR's ticks leave to a joiner and to somebody who leaves; null for everybody else.
        const share = leaveYearShare({ type: t, rules: t, method: pol?.method, employee: e, yearStart });
        const days = share
          ? leaveYearShareDays(share, fullYearDays)
          : e.hiredOn >= yearStart
            ? hireYearGrantDays({
                days: fullYearDays,
                typeCode: t.code,
                yearCycleOverride: t.yearCycleOverride,
                hiredOn: e.hiredOn,
                serviceEnd: e.terminatedOn,
              })
            : fullYearDays;
        // 7ee0135e revision 3 — null for everyone without a counting leave benefit date, i.e. exactly the run as it was.
        // Annual Leave is split over the year, so the day it is opened on does not matter; a type given in full has the
        // figure of the table that counts TODAY inside that year, not of 1 January: nothing raises it afterwards when a
        // year is opened late. `projectExpectedEntitlement` answers the same for the same day.
        const kept = templates.keptBandFor(e.employmentId, t.id, years);
        const split = benefitDateSplit({
          kept,
          type: t,
          rules: t,
          policy: pol,
          floor: (code, y) => pack.leave.entitlement(code, y),
          years,
          untickedRaw: days,
          currentDays: fullYearDays,
          overYear: creditRunCovers(t),
          cycleStart: yearStart,
          hiredOn: e.hiredOn,
          leaveCycle: null,
          asOf: splitOn,
          yearCycleOverride: t.yearCycleOverride,
          serviceEnd: e.terminatedOn,
          share,
        });
        // a4c7243d stage 3 — the preview's per-line figures, built from the values above (dry run only: a real
        // run never builds them, so nothing stored or staged changes). `balance` is added once it is known.
        // 7ee0135e revision 3 — with days of the earlier table in the figure, or as many days on both, the table named is the
        // one in force that day.
        const shownOn = split && (split.parts.some((part) => part.table === 'kept') || kept?.band?.days === split.currentDays) ? splitOn : yearEnd;
        const shownBand = shownOn === splitOn ? templates.bandFor(e.employmentId, t.id, years, splitOn) : templateBand;
        const figuresBase = dryRun
          ? {
              entitlementTable: (templates.winnerFor(e.employmentId, t.id, shownOn) ?? templates.winnerFor(e.employmentId, t.id, splitOn))?.templateName ?? null,
              serviceYears: years,
              band: shownBand,
              annualEntitlement: shownBand?.days ?? 0,
              grantStart: effectiveOn,
              yearEnd,
              terminatedOn: share?.leaverPart ? e.employmentEnd : (e.terminatedOn ?? null),
              pol,
              belowStatutoryFloor,
              prorated: days !== fullYearDays,
            }
          : null;
        // 2D (ADR-0040): earned types accrue through the year via accrueEarnedLeave, not this lump grant.
        if (isEarnedMethod(pol?.method)) {
          // r299 (3de1453a): the SAME skip for every type; the flag only tells the screen whether a run of
          // Earned Accrual will add the days (a type that earns) or nothing will (a stored method not in use).
          rows.push(logRow(e.employmentId, t.id, 'earned_method', earningNotInUse(t)));
          if (figuresBase) rows[rows.length - 1].figures = leaveYearGrantFigures({ ...figuresBase, prorated: false });
          continue;
        }
        if ((split?.days ?? days) <= 0) {
          // 9e2b2778 — the same skip; the detail only says which of the two figures above was the zero.
          rows.push({
            ...logRow(e.employmentId, t.id, 'no_entitlement'),
            noEntitlementDetail: fullYearDays <= 0 ? 'no_band' : 'prorated_to_zero',
            ...(fullYearDays <= 0
              ? {
                  // The table `templateBand` was asked of: today's Job Grade's own, or else the one still in force that day.
                  noEntitlementReason: noEntitlementReason(templates.winnerFor(e.employmentId, t.id, null) ?? templates.winnerFor(e.employmentId, t.id, splitOn), {
                    on: effectiveOn,
                    years,
                    typeHasTables: templates.hasTemplatesFor(t.id),
                  }),
                }
              : {}),
            ...(figuresBase ? { figures: leaveYearGrantFigures(figuresBase) } : {}),
          });
          continue;
        }
        const before = balanceBy.get(key) ?? 0;
        // Carry forward, for EVERY leave type (7cd914b1). This used to read
        // `t.code === 'ANNUAL' && carryEnabled(pol)`, which meant a non-annual type could not carry
        // anything no matter how it was configured — and the editor reinforced that by posting a hidden
        // carryForwardMax=0 for those types. The code gate is gone; CONFIGURATION now decides.
        //
        // NOTHING CHANGES FOR ANYONE UNTIL A SETTING CHANGES. Every non-annual type carries
        // carryForwardEnabled=false / NULL and carryForwardMax 0 today, so carryEnabled() is false and the
        // allowance is 0 — a full forfeit, byte-identical to the old branch. SICK and HOSPITALIZATION
        // included: their statutory annual reset (EA s.60F) is now expressed as their configuration rather
        // than as a hardcoded exception, which is the fa3f4ccb rev 5 precedent — the configured figure
        // wins and the statutory position is a warning, not a silent override.
        //
        // resolveCarryAllowance is the SINGLE definition of how much carries, shared with the projection
        // kernel. It handles the percentage mode and clamps it with carryForwardMax as a ceiling.
        const rawCarry = resolveCarryAllowance(pol, before);
        // Feedback b81d3c52 — Rounding Method: tidy the CALCULATED entitlement to a whole day BEFORE the
        // max-balance clamp, at the identical point every other engine rounds (hire grant / earned accrual
        // / the recalc kernel's projection) so the ledger and the kernel can never disagree. The carry-in
        // (`rawCarry`) is deliberately NOT rounded — a fractional carry-over plus a whole-day grant still
        // yields a fractional balance; rounding shapes the ENTITLEMENT, not every balance.
        // a76bbe93 — an up-front grant, so its rule is the type's Entitlement rounding (`creditRoundingFor`).
        const grantRounding = creditRoundingFor(pol);
        const grantRoundedRaw = split?.days ?? applyRounding(days, grantRounding.method, grantRounding.threshold, grantRounding.bands);
        // bc36c768 — THE NOT-CONFIGURED GATE HERE IS A ZEROED GRANT, NOT A `continue`, and the distinction
        // is the whole reason this gate reads differently from the other four.
        //
        // A `continue` at the `isEarnedMethod` line above would skip TWO more things below it:
        //   (a) the carry-forward cap forfeit — the NEGATIVE row that removes prior-year balance above the
        //       carry allowance. Skipping it leaves excess balance sitting untouched forever.
        //   (b) the grant row itself, which is ALWAYS written even at 0 days because it is openLeaveYear's
        //       own idempotency open-marker (openedSet) AND the expiry sweep's "year was opened" marker.
        //       expireCarriedLeave short-circuits on the missing marker (`openMarker.n === 0 ⇒ continue`),
        //       so carried leave for this type would never expire that year either.
        //
        // So the type is resolved exactly as it always was and only the GRANT is forced to zero, here,
        // BEFORE applyMaxBalance. The forfeit computation and the always-written 0-day marker row survive
        // intact, which is what keeps carry-forward and expiry working through an unconfigured year.
        //
        // ONE DISCLOSED CONSEQUENCE, pinned by a test: with the grant at 0 the max-balance clamp has more
        // headroom, so `carry` can come out HIGHER — and the forfeit correspondingly SMALLER — than a
        // configured year would produce. That is real and small and upward, and it is the price of keeping
        // carry and expiry running at all. The alternative (switching the carry rules off for the year)
        // would leave excess balances untouched and carried leave never expiring, which is worse.
        const grantRounded = isAccrualUnconfigured(t) ? 0 : grantRoundedRaw;
        if (movedOn) {
          // 54667f1a — the year's figure less what this year has already given (`entitlementGrantedRowCond`), which is also what
          // a recalculation would post (`projectExpectedEntitlement`), with the same maximum. Nothing is carried or cut: this
          // leave year was opened before. Dated the day of the change, and never less than nothing: no day is taken back.
          const target = pol?.maxBalanceDays != null ? Math.min(grantRounded, Math.max(0, pol.maxBalanceDays)) : grantRounded;
          const rest = round2(target - (heldForYearBy.get(key) ?? 0));
          if (rest <= 0) {
            skipped += 1;
            rows.push(logRow(e.employmentId, t.id, 'already_open'));
            continue;
          }
          if (!dryRun) {
            await tx.insert(leaveLedger).values({
              tenantId: ctx.tenantId,
              employmentId: e.employmentId,
              leaveTypeId: t.id,
              entryType: 'accrual',
              days: rest.toFixed(2),
              effectiveOn: movedOn > effectiveOn ? movedOn : effectiveOn,
              generationRunId,
            });
          }
          granted += 1;
          rows.push({
            ...logRow(e.employmentId, t.id, 'granted'),
            days: rest,
            carry: before,
            belowStatutoryFloor,
            ...(figuresBase
              ? { figures: leaveYearGrantFigures({ ...figuresBase, splitByBenefitDate: split !== null && split.raw !== days, balance: { before, rawCarry: before, carry: before, forfeit: 0, calculated: grantRounded, grant: rest } }) }
              : {}),
          });
          continue;
        }
        // Feedback 9d8cf621 — Maximum Balance Days: clamp the carry-in AND this year's grant so the
        // resulting balance (carry + grant) never exceeds the resolved band's cap. Reducing the carry
        // increases the forfeit below by construction (forfeit = before − carry). No cap ⇒ pass-through.
        const { carry, grant: grantDays } = applyMaxBalance(rawCarry, grantRounded, pol?.maxBalanceDays);
        const forfeit = Math.max(0, before - carry);
        if (forfeit > 0) {
          // 93249794 dryRun: compute the identical forfeit and write NOTHING. The counter still moves, so
          // the preview reports the same `forfeits` the commit will — preview-must-not-lie (2c7c6385).
          if (!dryRun) {
            await tx.insert(leaveLedger).values({
              tenantId: ctx.tenantId,
              employmentId: e.employmentId,
              leaveTypeId: t.id,
              entryType: 'adjustment',
              days: (-forfeit).toFixed(2),
              // r193: the cap forfeit is dated with the grant it pairs with, never separately. Dating the
              // forfeit at 1 January while the grant lands in August would leave the employee stripped of
              // their carry for seven months before the replacement days arrived.
              effectiveOn,
              reason: CARRY_FORFEIT_REASON_CAP,
              generationRunId,
            });
          }
          forfeits += 1;
        }
        // Feedback 9d8cf621: post the (possibly Maximum-Balance-clamped) grant. The row is ALWAYS written —
        // even at 0 days when the cap is already reached — because it is openLeaveYear's own idempotency
        // open-marker (openedSet) and the expiry sweep's "year was opened" marker.
        if (!dryRun) {
          await tx.insert(leaveLedger).values({
            tenantId: ctx.tenantId,
            employmentId: e.employmentId,
            leaveTypeId: t.id,
            entryType: 'accrual',
            // ⚠️ r193: `effectiveOn`, not `yearStart` — the date this pair's leave year actually starts.
            // This row is also the idempotency marker AND the expiry sweep's "year was opened" marker,
            // which is why BOTH of those now match on the year rather than on 1 January
            // (`yearOpenMarkerCond`). Moving this line without moving those double-grants entitlement.
            days: grantDays.toFixed(2),
            effectiveOn,
            generationRunId,
          });
        }
        granted += 1;
        rows.push({
          employmentId: e.employmentId,
          leaveTypeId: t.id,
          // The bc36c768 marker is reported as its OWN outcome rather than as "granted 0 days", because
          // "HR has not chosen an earning method" and "the configuration says zero" are different facts
          // and only the first is something HR can go and fix. The behaviour is identical either way —
          // the row is written and `granted` counts it, exactly as before this item.
          outcome: isAccrualUnconfigured(t) ? 'unconfigured_method' : 'granted',
          days: grantDays,
          carry,
          forfeit,
          belowStatutoryFloor,
          earnedMethodNotAnnualLeave: false,
          ...(figuresBase
            ? {
                figures: leaveYearGrantFigures({
                  ...figuresBase,
                  splitByBenefitDate: split !== null && split.raw !== days,
                  balance: { before, rawCarry, carry, forfeit, calculated: grantRounded, grant: grantDays },
                }),
              }
            : {}),
        });
      }
    }

    // One summary event; the ledger rows are the per-item audit (high-volume per-item
    // writes with their own append-only table — deliberate substrate skip).
    //
    // 93249794 dryRun: a PREVIEW MUST LEAVE NO TRACE, so the event is skipped entirely — the same rule
    // accrueEarnedLeave's preview follows. The Generate Entitlement screen appends its OWN
    // `leave-generation.run` event on the commit path (core/leave-generation.ts), carrying the scope this
    // event has no field for.
    if (!dryRun) {
      const payload = { year: p.year, granted, skipped, forfeits };
      // A batch of a background run hands the payload over; the run appends one event for the whole cohort.
      if (run) run.onSummary(payload);
      else await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-year',
        aggregateId: ctx.tenantId,
        eventType: 'leave-year.opened',
        actor: actorOf(ctx),
        payload,
      });
    }
    if (dryRun) for (const r of rows) r.heldForYear = heldForYearBy.get(`${r.employmentId}|${r.leaveTypeId}`) ?? 0;
    return { granted, skipped, forfeits, packBlocked, rows };
  }, snapshot);
}

/** A non-granting log line — every one of these outcomes moves no days, so the four numbers are fixed. */
function logRow(
  employmentId: string,
  leaveTypeId: string,
  outcome: LeaveYearGrantOutcome,
  earnedMethodNotAnnualLeave = false,
): LeaveYearGrantRow {
  return { employmentId, leaveTypeId, outcome, days: 0, carry: 0, forfeit: 0, belowStatutoryFloor: false, earnedMethodNotAnnualLeave };
}

/**
 * a4c7243d stage 3 — packs the values `openLeaveYear` has just used for one pair into its display figures.
 * Arithmetic only where the engine's own result is a sum it never named (the final balance it leaves, the
 * service days inside the window it granted for); every input is the engine's. Display only.
 */
function leaveYearGrantFigures(p: {
  entitlementTable: string | null;
  serviceYears: number;
  band: ServiceBand | null;
  annualEntitlement: number;
  grantStart: string;
  yearEnd: string;
  terminatedOn: string | null;
  pol: ResolvedPolicy | null;
  belowStatutoryFloor: boolean;
  prorated: boolean;
  /** 7ee0135e revision 3 — a leave benefit date gave part of this year the earlier Job Grade's table. */
  splitByBenefitDate?: boolean;
  balance?: { before: number; rawCarry: number; carry: number; forfeit: number; calculated: number; grant: number };
}): LeaveYearGrantFigures {
  const windowEnd = p.terminatedOn != null && p.terminatedOn < p.yearEnd ? p.terminatedOn : p.yearEnd;
  const carryOn = carryEnabled(p.pol);
  const b = p.balance;
  const warnings: LeaveYearGrantWarning[] = [];
  if (p.belowStatutoryFloor) warnings.push('below_statutory_floor');
  if (p.prorated) warnings.push('prorated_first_year');
  if (p.splitByBenefitDate) warnings.push('leave_benefit_date');
  if (b && b.forfeit > 0) warnings.push('carry_forfeited');
  if (b && b.carry < b.rawCarry) warnings.push('max_balance_capped_carry');
  if (b && b.grant < b.calculated) warnings.push('max_balance_capped_grant');
  return {
    entitlementTable: p.entitlementTable,
    serviceYears: p.serviceYears,
    tier: p.band ? { fromYears: p.band.fromYears, toYears: p.band.toYears ?? null } : null,
    annualEntitlement: p.annualEntitlement,
    eligibleServiceDays: Math.max(0, daysInclusive(p.grantStart, windowEnd)),
    earnedToDate: null,
    carryForwardDays: p.pol ? (carryOn ? (p.pol.carryMax ?? 0) : 0) : null,
    carryForwardPercent: carryOn ? (p.pol?.carryPercent ?? null) : null,
    actualCarryForward: b ? b.carry : null,
    maximumBalance: p.pol?.maxBalanceDays ?? null,
    existingBalance: b ? b.before : null,
    calculatedEntitlement: b ? b.calculated : null,
    finalBalance: b ? Math.round((b.before - b.forfeit + b.grant) * 100) / 100 : null,
    warnings,
  };
}

// ── Earned accrual (ADR-0040 / 2D-1) ──────────────────────────────────────────────────────────────
/** Lump-sum policies (the default) grant at hire + year-open; these earn through the year instead.
 *
 *  bc36c768 added 'earned_daily' and KEPT 'earned_quarterly'. The reporter's list is three choices — None,
 *  Monthly Accrual, Daily Accrual — and quarterly is gone from the dropdown; but a value the open contract
 *  still permits (db/schema.ts leave_type.accrual_method carries no DB CHECK) must keep computing what it
 *  always computed. Retiring a CHOICE and re-interpreting every value already stored under it are two
 *  different changes and only the first was asked for. Deleting the recognition here would collapse a
 *  stored 'earned_quarterly' onto the LUMP path, i.e. hand its holders a full year up front — the exact
 *  silent-downgrade class eee43966 already cost this codebase once.
 *
 *  54667f1a: defined in lib/leave-earning.ts, beside the question which leave types may use them. */
export { EARNED_METHODS, isEarnedMethod };

/**
 * a76bbe93 (migration 9640, ADR 2026-12-16-leave-entitlement-rounding-one-setting) — WHICH ROUNDING RULE OWNS A
 * CREDITED FIGURE. One answer per figure, decided by the resolved earning method and nothing else:
 *
 *   - an EARNED (accrual) method → `leave_type.rounding_*`, the Earned to Date rule. It rounds the accrual
 *     cumulative, the projection kernel's earned branch and the Earned to Date figure shown for that type.
 *   - every other method (leave given up front) → `leave_type.entitlement_rounding_*`. It rounds the hire grant,
 *     the year-open grant, the projection kernel's up-front branches and the Earned to Date figure shown for
 *     that type. The displayed Entitlement (`displayEntitlementFor`) reads the same columns, as it always has.
 *
 * Before a76bbe93 every credited figure read `rounding_*`. Migration 9640 copied `rounding_*` into the
 * entitlement columns of every up-front type that had no Entitlement rounding, and refuses to apply while a
 * live up-front type stores two different rules, so this switch moves no figure on the day it ships.
 *
 * Every caller that rounds a credited or credited-derived figure asks here; a second spelling of the split is
 * how the grant engines and the kernel would come to disagree by a day.
 */
export function creditRoundingFor(pol: ResolvedPolicy | null | undefined): {
  method: LeaveRoundingMethod | undefined;
  threshold: number | null | undefined;
  bands: RoundingBand[] | null | undefined;
} {
  if (pol == null) return { method: undefined, threshold: undefined, bands: undefined };
  return isEarnedMethod(pol.method)
    ? { method: pol.roundingMethod, threshold: pol.roundingThreshold, bands: pol.roundingBands }
    : { method: pol.entitlementRoundingMethod, threshold: pol.entitlementRoundingThreshold, bands: pol.entitlementRoundingBands };
}

/**
 * 2e1666ba Part 2 — YEARLY ACCRUAL: "the year's entitlement is credited once the employee completes each full
 * year of service, on their joining anniversary. Nothing is credited before the first anniversary."
 *
 * It is an earned method like Monthly and Daily Accrual in every respect but its arithmetic: for the types that may
 * earn (lib/leave-earning.ts), skipped by the year-open and the hire grant, credited by Run Earned Accrual, projected
 * by the recalc kernel, and shaped by the same rounding, carry-forward and Maximum Balance rules — because all of
 * those ask `isEarnedMethod`, and the arithmetic lives in the one shared kernel, `earnedToDateFor`.
 *
 * ⚠️ IT IS NOT SUBJECT TO THE ANNIVERSARY-TO-CALENDAR FIRST-YEAR GRANT. For Monthly and Daily Accrual an a2c
 * hire year is granted its part-year share up front (d58bfa3f). That grant is exactly what Yearly Accrual says
 * must not happen ("nothing before the first anniversary"), so both granting paths ask `a2cFirstYearGrantApplies`,
 * which declines it for this method only; every other method keeps the a2c first year unchanged.
 */
export const YEARLY_ACCRUAL_METHOD = 'earned_yearly';

/**
 * 2e1666ba rev 4 — YEARLY ACCRUAL CREDITED ON THE LAST DAY OF THE YEAR: "the full year's leave once the leave year is
 * completed. Nothing can be taken from it before then."
 *
 * The Earning Method dropdown now offers Monthly, Daily and Yearly Accrual, and Monthly and Yearly carry a "Credit on"
 * choice. Yearly on the 1st day of the year is leave given up front, stored exactly as before (null, 'none' or
 * 'grant_on_hire_prorated'); Yearly on the last day of the year is THIS method. Its arithmetic, in `earnedToDateFor`:
 *
 *  - nothing until the last day of the leave-cycle year (`leaveCycleEnd` of the cycle that holds `asOf`);
 *  - on that day the year's entitlement, or, for an employee who joined during a calendar-cycle year, the share the
 *    leave given up front grants for that year (`hireYearGrantDays`, the hire grant's own shaping), so the two
 *    credit days of Yearly Accrual differ in WHEN the days arrive and never in how many;
 *  - an Anniversary Year cycle opens in the hire month, so its first year is a whole year.
 *
 * It is an earned method in every other respect: for the types that may earn, skipped by the year-open and the hire grant,
 * credited by Run Earned Accrual on a run dated the year's last day, projected by the recalc kernel, shaped by the
 * Earned to Date rounding, carry-forward and Maximum Balance rules. Like Yearly Accrual on the joining anniversary it
 * declines the Anniversary to Calendar up-front first year (`a2cFirstYearGrantApplies`): that grant is what "nothing
 * before the year's last day" rules out, and its part-year share is credited on 31 December instead.
 */
export const YEARLY_END_ACCRUAL_METHOD = 'earned_yearly_end';

/** Anniversary to Calendar's up-front first-year grant, for a resolved method: every method except the two Yearly
 *  Accrual methods that credit nothing before a date (see `YEARLY_ACCRUAL_METHOD`, `YEARLY_END_ACCRUAL_METHOD`). The
 *  two kernels that decide between the a2c grant and the earned arithmetic — `accrueEarnedLeave` and
 *  `projectExpectedEntitlement` — both ask this, so they cannot disagree. */
export function a2cFirstYearGrantApplies(
  override: string | null | undefined,
  typeCode: string,
  hiredOn: string,
  asOf: string,
  method: string | null | undefined,
): boolean {
  return (
    method !== YEARLY_ACCRUAL_METHOD &&
    method !== YEARLY_END_ACCRUAL_METHOD &&
    isA2cFirstYear(override, typeCode, hiredOn, asOf)
  );
}

/**
 * 2e1666ba — THE DATE SERVICE YEAR `year − hire year` IS COMPLETED: the joining anniversary in `year`. A 29 February
 * joiner's anniversary in an ordinary year is 28 February, so a year is never skipped (the same clamp
 * `effectiveAccrualDay` applies to a credit day). Pure date-only arithmetic, no instant, no timezone.
 */
export function joiningAnniversary(hiredOn: string, year: number): string {
  const mm = hiredOn.slice(5, 7);
  const lastDay = new Date(Date.UTC(year, Number(mm), 0)).getUTCDate();
  const day = Math.min(Number(hiredOn.slice(8, 10)), lastDay);
  return `${String(year).padStart(4, '0')}-${mm}-${String(day).padStart(2, '0')}`;
}

/** 2e1666ba — how many full years of service were completed on a day inside [from, asOf], both ends included.
 *  The hire date itself completes nothing; the first anniversary completes year one. */
export function completedServiceYearsBetween(hiredOn: string, from: string, asOf: string): number {
  if (asOf < from) return 0;
  let n = 0;
  for (let y = Math.max(Number(hiredOn.slice(0, 4)) + 1, Number(from.slice(0, 4))); y <= Number(asOf.slice(0, 4)); y += 1) {
    const anniversary = joiningAnniversary(hiredOn, y);
    if (anniversary >= from && anniversary <= asOf) n += 1;
  }
  return n;
}

/**
 * r299 (3de1453a) — IS THIS THE ANNUAL LEAVE? One predicate.
 *
 * ⚠️ 54667f1a — IT NO LONGER SAYS WHICH TYPES EARN OVER THE YEAR. That is `lib/leave-earning.ts` now: Annual Leave and
 * every type HR has set to an earned method. This one decides what belongs to Annual Leave itself: the one Annual Leave,
 * the share a joiner is given up front, the statutory minimum, carry forward and leaver figures. The rule below is how it
 * came to be, and why it asks the role first.
 *
 * THE REPORTER'S RULE, verbatim: "Only Annual Leave (*Annual Leave) is subject to the Earned Accrual
 * concept. All other leave types are managed based on entitlement and should not be included in the
 * Earned Accrual process."
 *
 * It REPLACED `STANDING_LEAVE_CODES` wherever the earned sweep, or a screen describing that sweep, decided
 * coverage — and it was wrong twice over. The constant let SICK and HOSPITALIZATION be earned (the
 * reporter's rule of the time forbade it), and it asked the CODE, so a tenant's own Annual Leave on a code the pack
 * never seeded (production's `AL` "*Annual Leave") could never accrue a day. `leave_type.role` (65f466e2)
 * is the tenant-independent answer to "what IS this type", and `leaveTypeIs` asks it first, falling back to
 * the seeded code `ANNUAL` only for a row nobody has classified — which keeps every unclassified tenant's
 * Annual Leave accruing exactly as before.
 *
 * ⚠️ `STANDING_LEAVE_CODES` ITSELF IS DELIBERATELY UNTOUCHED. `openLeaveYear` still enters its three codes
 * whatever the configuration says, and the carry-expiry sweep, `isA2cFirstYear`, `hireYearGrantDays` and
 * the pack's statutory floor still key on the code `ANNUAL`. Those decide HOW MANY days people receive;
 * moving them to the role moves day counts and is a separate, recorded change (see the r299 round entry).
 *
 * Pure and DB-free, but it lives in this module because `leaveTypeIs` does; screens receive its RESULT as
 * a boolean decided on the server, never the function (a client island cannot import this file).
 */
export function isEarnedAccrualType(lt: { role?: string | null; code?: string | null } | null | undefined): boolean {
  return leaveTypeIs(lt, 'annual');
}

/**
 * bc36c768 — THE NOT-CONFIGURED GATE, as one predicate every granting and projecting path asks.
 *
 * A leave type carrying `accrual_unconfigured` grants nothing and earns nothing until HR saves an earning
 * method. It is ONE function rather than five inline `!= null` tests because the five call sites must
 * agree exactly: a path that forgets the gate resolves the cleared type as LUMP and hands out a full
 * year's entitlement that nothing in this system can take back.
 *
 * Deliberately a null test on the marker alone — NOT "the method is absent". Those are different states
 * and only this one is safe: an absent method has always meant the lump path, and every leave type in
 * production read that way for years.
 */
export function isAccrualUnconfigured(rules: { accrualUnconfigured?: Date | string | null } | null | undefined): boolean {
  return rules?.accrualUnconfigured != null;
}
/** Accrual periods from `start` through `asOf`, inclusive of the current period (month or quarter). */
function accrualPeriods(start: string, asOf: string, method: string): number {
  const [sy, sm] = start.split('-').map(Number);
  const [ay, am] = asOf.split('-').map(Number);
  if (method === 'earned_quarterly') {
    return Math.max(0, (ay - sy) * 4 + (Math.floor((am - 1) / 3) - Math.floor((sm - 1) / 3)) + 1);
  }
  return Math.max(0, (ay - sy) * 12 + (am - sm) + 1);
}

/** ADR-0040 2D-2: the start of an employee's current earned-accrual cycle as of `asOf`.
 *  calendar → 1 Jan of asOf's year. anniversary → the most-recent hire-month anniversary on/before
 *  asOf (so each employee's cycle is anchored to their hire month; a joiner's first cycle starts at
 *  hire). Returns ISO yyyy-mm-01. */
export function earnedCycleStart(hiredOn: string, asOf: string, cycle: string | null | undefined): string {
  if (cycle !== 'anniversary') return `${asOf.slice(0, 4)}-01-01`;
  const hireMonth = hiredOn.slice(5, 7);
  const [ay, am] = asOf.split('-').map(Number);
  const cycleYear = am >= Number(hireMonth) ? ay : ay - 1;
  return `${cycleYear}-${hireMonth}-01`;
}

/**
 * c8052ae3 — THE LAST DAY OF THE CYCLE THAT OPENS AT `cycleStart`, inclusive.
 *
 * ⚠️ THIS EXISTS BECAUSE A CYCLE HAD A START AND NO END, AND THAT COST A CUSTOMER 147 LEDGER ROWS.
 * Every "how much has this cycle already granted" sum in this file filtered ledger rows on
 * `effectiveOn >= cycleStart` with NO UPPER BOUND. A tenant that had opened the 2027 and 2028 leave
 * years ahead therefore had those years' 1-January grants counted as "already granted THIS cycle": the
 * profile recalc read 180.00 posted against a single-year expectation of 60.00 and clawed back −120.00,
 * driving Hospitalization Leave to −60.00 on an ordinary profile save. The recalc audit says so in its
 * own words (previous 180.00 → new 60.00).
 *
 * Calendar cycle (`YYYY-01-01`) ⇒ `YYYY-12-31`. Anniversary cycle (`YYYY-MM-01`) ⇒ the day before the
 * next anniversary. Pure UTC calendar arithmetic on a date-only string — it derives nothing from an
 * instant, so no tenant-timezone question arises (the DATES rule is about `new Date()`, not about
 * adding a year to a stored ISO date).
 *
 * INCLUSIVE, because ledger comparisons here are `<=`: a 31-December accrual belongs to its own year.
 *
 * A cycle that opens in 9999 stops at the last calendar day there is (52307561: a leave benefit date may be that far ahead). The
 * day after it has a five-digit year, which neither a stored date nor a text comparison can hold.
 */
export function leaveCycleEnd(cycleStart: string): string {
  const [y, m, d] = cycleStart.split('-').map(Number);
  if (y >= 9999) return '9999-12-31';
  return new Date(Date.UTC(y + 1, m - 1, d) - 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`, INCLUSIVE of both ends. UTC arithmetic on date-only strings, so no
 *  timezone or DST offset can shorten a day. Negative windows clamp to 0 at the call sites that care. */
function daysInclusive(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000) + 1;
}

/** The ACTUAL length of the leave-year window that opens at `cycleStart` — 365, or 366 across a leap day.
 *  The reporter's "Days in Leave Year": a 20-day entitlement divides by 365 in an ordinary year and by 366
 *  in a leap one, so the daily slice is right in both.
 *
 *  Deliberately NOT the hardcoded /365 of `a2cFirstYearEntitledToDate`. That divisor is fixed on purpose —
 *  it pins the 19.73 reference figure of a DIFFERENT model (an up-front part-year grant whose value does
 *  not move with asOf). Only the arithmetic SHAPE is similar; reusing it here would be wrong in a leap
 *  year and would couple two settings that have no reason to move together. */
function leaveYearLength(cycleStart: string): number {
  const [y, m, d] = cycleStart.split('-').map(Number);
  return Math.round((Date.UTC(y + 1, m - 1, d) - Date.UTC(y, m - 1, d)) / 86400000);
}

/**
 * bc36c768 — THE CONFIGURED CREDIT DAY, CLAMPED TO A DAY THAT EXISTS IN `asOf`'s MONTH.
 *
 * The reporter asked for any day from 1 to 31, and named the awkward case themselves: day 31 must credit
 * on 28 February in an ordinary year and on 29 February in a leap one. A month that never reaches the
 * configured day would be SKIPPED ENTIRELY, and a skipped month is a permanent hole in a cumulative
 * to-date model — the accrual engine only ever tops UP (`toGrant > 0`), so nothing later fills it in.
 *
 * Absent ⇒ 1, which makes every comparison below vacuously true and the whole gate byte-identical to the
 * behaviour every existing configuration has today.
 */
export function effectiveAccrualDay(asOf: string, accrualDay?: number | null): number {
  const wanted = accrualDay == null ? 1 : Math.min(31, Math.max(1, Math.trunc(accrualDay)));
  const [y, m] = asOf.split('-').map(Number);
  // Day 0 of the NEXT month is the last day of this one — leap-correct without a leap-year branch.
  const lastDayOfMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Math.min(wanted, lastDayOfMonth);
}

/**
 * r303 (31492f74) — THE DATE AN EARNED METHOD STARTS COUNTING FROM, lifted out of `earnedToDateFor` verbatim
 * (both of its branches) so the Leave Summary explanation can say which joiner rule applies without holding
 * a second copy of it. The cycle start for anyone hired on or before it and for every anniversary cycle; for a
 * calendar-cycle joiner, the hire DATE on earned_daily and the first of the hire MONTH on the monthly and
 * quarterly methods. See `earnedToDateFor`'s header for why the two differ.
 */
export function earnedAccrualStart(p: {
  method: string | null | undefined;
  cycleStart: string;
  hiredOn: string;
  leaveCycle: string | null | undefined;
}): string {
  if (p.leaveCycle === 'anniversary' || p.hiredOn <= p.cycleStart) return p.cycleStart;
  // 2e1666ba — Yearly Accrual counts service from the hire date itself, as Daily Accrual does.
  return p.method === 'earned_daily' || p.method === YEARLY_ACCRUAL_METHOD ? p.hiredOn : `${p.hiredOn.slice(0, 7)}-01`;
}

/**
 * bc36c768 — THE ONE EARNED-TO-DATE KERNEL. Returns the RAW cumulative an employee has earned in the
 * current cycle as of `asOf`, BEFORE rounding and before any max-balance room cap.
 *
 * ⚠️ WHY THIS FUNCTION EXISTS AT ALL, and it is the single most important change in the item.
 * `accrueEarnedLeave` (the engine that credits) and `projectExpectedEntitlement` (the kernel that
 * reprojects) carried TWO INDEPENDENT COPIES of this arithmetic — `const totalPeriods = method ===
 * 'earned_quarterly' ? 4 : 12` and then `(days / totalPeriods) * elapsed`, written out twice. Adding the
 * earned_daily branch or the accrual-day gate to only one of them would make the recalc kernel project
 * the monthly figure while the accrual engine credits the daily one, and the file's own comment beside
 * the projection names the consequence verbatim: "a permanent oscillating delta" posted on every profile
 * edit, forever, in both directions. Both call sites now call THIS, and there is no second copy to drift.
 *
 * THE THREE BRANCHES:
 *
 *  - earned_monthly — 1/12 per whole month elapsed, inclusive of the current month, EXCEPT that the
 *    current month counts only once its configured credit day has been reached (see effectiveAccrualDay).
 *    An absent accrualDay makes that gate vacuous, so an unconfigured day is byte-identical to today.
 *
 *  - earned_quarterly — untouched, and kept for the reason `isEarnedMethod` still recognises it.
 *
 *  - earned_daily — `min((annualDays / leaveYearDays) * daysElapsedInclusive, annualDays)`, where
 *    leaveYearDays is the ACTUAL length of the resolved cycle (365 or 366). The reporter's worked example
 *    holds exactly: 20 / 365 × 182 = 9.97.
 *
 * ⚠️ THE JOINER GUARD, and why earned_daily does NOT anchor on cycleStart. The monthly engine anchors a
 * calendar-cycle mid-year joiner at their HIRE MONTH START, never at the cycle start. Carrying that
 * "cycleStart → asOf" window into a DAILY model would let an employee hired 2026-06-15 accrue from
 * 2026-01-01 — roughly five and a half months of leave they never worked — and because the engine only
 * ever posts a POSITIVE top-up (`toGrant > 0`) it could never claw a penny of it back. So for
 * earned_daily the anchor is the HIRE DATE ITSELF, not the hire month start. earned_monthly keeps its
 * existing month-start rule exactly as it was.
 *
 * (An ANNIVERSARY-cycle employee still anchors at cycleStart on BOTH branches, because their cycle start
 * IS their hire-month anniversary. For a mid-month joiner that grants them the part-month before their
 * hire date, which is the behaviour monthly accrual has always had; matching it was chosen over silently
 * giving anniversary employees a different first cycle than the one they have today.)
 */
export function earnedToDateFor(p: {
  /** The RESOLVED accrual method. Anything not in EARNED_METHODS yields 0 — this kernel is only ever
   *  reached behind an `isEarnedMethod` guard, and returning 0 for a lump method is the honest answer
   *  rather than a silent 1/12. */
  method: string | null | undefined;
  /** bc36c768 — the configured credit day, 1..31. null/absent ⇒ 1 (today's behaviour). Monthly only. */
  accrualDay?: number | null;
  /** The FULLY RESOLVED annual entitlement (statutory floor ∨ benefit-scheme band ∨ policy days). */
  annualDays: number;
  /** The current cycle's window start (earnedCycleStart over the EFFECTIVE per-type cycle). */
  cycleStart: string;
  /** The employee's hire date — the joiner anchor on both branches. */
  hiredOn: string;
  /** The EFFECTIVE cycle for this (type, company) pair: 'anniversary' or anything else (⇒ calendar). */
  leaveCycle: string | null | undefined;
  asOf: string;
  /** 2e1666ba rev 4 — Yearly Accrual on the last day of the year only: the leave type's code and RAW stored cycle
   *  and the employee's last day of service, which shape a joiner's first-year share exactly as the hire grant
   *  shapes it (`hireYearGrantDays`). Every other method ignores them. */
  typeCode?: string;
  yearCycleOverride?: string | null;
  serviceEnd?: string | null;
  /** 80f9d462 — the part of the year a rule of the leave type leaves to this employee (`leaveYearShare`), for the same
   *  method. It replaces the three facts above; null or absent: no rule counts, and they shape the first year as before. */
  share?: LeaveYearShare | null;
}): number {
  const { method, annualDays, cycleStart, hiredOn, leaveCycle, asOf } = p;
  if (!isEarnedMethod(method)) return 0;
  if (!(annualDays > 0)) return 0;

  // 2e1666ba rev 4 — earned_yearly_end: nothing before the last day of the leave-cycle year that holds `asOf`, then
  // the year's entitlement on it. `cycleStart` is that year's start, so `asOf` can only reach its end, never pass it.
  // A calendar-cycle joiner's first year is the share the up-front path grants for it, shaped by the same function
  // the hire grant and the year-open use (months remaining for ANNUAL, the a2c part-year, in full otherwise). An
  // anniversary cycle opens in the hire month, so its first year is whole, and so is every year after the first.
  if (method === YEARLY_END_ACCRUAL_METHOD) {
    if (asOf < leaveCycleEnd(cycleStart) || hiredOn > asOf) return 0;
    const joinedThisYear = leaveCycle !== 'anniversary' && hiredOn > cycleStart;
    const days = p.share
      ? leaveYearShareDays(p.share, annualDays)
      : joinedThisYear
      ? hireYearGrantDays({
          days: annualDays,
          typeCode: p.typeCode ?? '',
          yearCycleOverride: p.yearCycleOverride ?? null,
          hiredOn,
          serviceEnd: p.serviceEnd ?? null,
        })
      : annualDays;
    return round2(Math.min(days, annualDays));
  }

  if (method === 'earned_daily') {
    // a4c7243d stage 3 — the working is read from `earnedDailyWorking`, which the explanation prints, so the
    // sentence "20.00 ÷ 365 × 91 days" and this figure are the same three numbers.
    const w = earnedDailyWorking({ cycleStart, hiredOn, leaveCycle, asOf });
    return round2(Math.min((annualDays / w.yearDays) * w.serviceDays, annualDays));
  }

  // 2e1666ba Part 2 — earned_yearly: the year's entitlement for every full year of service completed inside
  // this cycle, i.e. whose joining anniversary falls between the cycle start and `asOf`. A leave cycle is one
  // year long, so that is at most one anniversary, and the cap keeps it to one year's entitlement whatever the
  // window. Nothing before the first anniversary: the hire date completes no year.
  if (method === YEARLY_ACCRUAL_METHOD) {
    const completed = completedServiceYearsBetween(hiredOn, cycleStart, asOf);
    return round2(Math.min(annualDays * completed, annualDays));
  }

  // a4c7243d stage 3 — the period count is read from `earnedPeriodWorking`, which the explanation prints.
  const { totalPeriods, periods: elapsed } = earnedPeriodWorking({ method, accrualDay: p.accrualDay, cycleStart, hiredOn, leaveCycle, asOf });
  return round2((annualDays / totalPeriods) * elapsed);
}

/**
 * a4c7243d stage 3 — THE DAILY METHOD'S WORKING, the three numbers `earnedToDateFor`'s earned_daily branch
 * multiplies: the leave year's actual length, and the days of service counted from `from` to `asOf`
 * (inclusive). Lifted out of that branch, which now calls this, so the explanation on screen ("20.00 ÷ 365 ×
 * 91 days = 4.99") can never print a different working from the figure the engine credits.
 */
export function earnedDailyWorking(p: {
  cycleStart: string;
  hiredOn: string;
  leaveCycle: string | null | undefined;
  asOf: string;
}): { from: string; yearDays: number; serviceDays: number } {
  const from = earnedAccrualStart({ method: 'earned_daily', cycleStart: p.cycleStart, hiredOn: p.hiredOn, leaveCycle: p.leaveCycle });
  return { from, yearDays: leaveYearLength(p.cycleStart), serviceDays: Math.max(0, daysInclusive(from, p.asOf)) };
}

/**
 * a4c7243d stage 3 — THE MONTHLY / QUARTERLY METHOD'S WORKING: how many periods the year divides into and how
 * many have been earned by `asOf` (the current one only once its credit day has arrived). Lifted out of
 * `earnedToDateFor`, which now calls this, for the same reason as `earnedDailyWorking`.
 */
export function earnedPeriodWorking(p: {
  method: string | null | undefined;
  accrualDay?: number | null;
  cycleStart: string;
  hiredOn: string;
  leaveCycle: string | null | undefined;
  asOf: string;
}): { from: string; totalPeriods: number; periods: number; creditDay: number } {
  const method = p.method ?? 'earned_monthly';
  const totalPeriods = method === 'earned_quarterly' ? 4 : 12;
  const from = earnedAccrualStart({ method, cycleStart: p.cycleStart, hiredOn: p.hiredOn, leaveCycle: p.leaveCycle });
  let periods = accrualPeriods(from, p.asOf, method);
  // The accrual-day gate, monthly only. The CURRENT period counts only once its credit day has arrived;
  // before that, this month's slice has not been earned. Applied to the RAW period count and clamped
  // afterwards, so a configured day still withholds December's slice at the very end of a full cycle.
  const creditDay = effectiveAccrualDay(p.asOf, p.accrualDay);
  if (method === 'earned_monthly' && Number(p.asOf.slice(8, 10)) < creditDay) {
    periods -= 1;
  }
  return { from, totalPeriods, periods: Math.max(0, Math.min(totalPeriods, periods)), creditDay };
}

/** The inputs `earnedToDateFor` takes, named once for the explanation helpers below. */
export type EarnedToDateInput = Parameters<typeof earnedToDateFor>[0];

/**
 * a4c7243d stage 3 — EARNED BY THE RULE ON `asOf`, AND THE NEXT DATE THAT FIGURE GROWS.
 *
 * `raw` is the kernel's figure before rounding (what the working prints); `figure` is exactly the accrual engine's own per-period number before its Maximum Balance room cap: the
 * kernel (`earnedToDateFor`) through the leave type's Earned to Date rounding (`applyRounding`), in the order
 * `accrueEarnedLeave` applies them. `nextChangeOn` is found by ASKING THE SAME KERNEL day by day up to the
 * cycle's last day (at most 366 pure calls, no read), never by restating any method's calendar, so a credit day,
 * a quarter, an anniversary or the year-end are all answered by the one rule. null ⇒ the figure does not grow
 * again this leave year.
 */
export function earnedByRuleAt(
  p: EarnedToDateInput,
  rounding: { method: string | null | undefined; threshold?: string | number | null; bands?: unknown },
  /** 7ee0135e revision 3 — the leave benefit date's split of the kernel's figure on a day; absent or null = unsplit. */
  splitAt?: (untickedRaw: number, asOf: string) => EntitlementSplit | null,
): { raw: number; figure: number; nextChangeOn: string | null; split?: EntitlementSplit } {
  // The input re-dated, then the kernel: `earnedToDateFor` keeps exactly its two engine call sites
  // (test/leave-earning-method-simplified.test.ts counts them).
  const at = (asOf: string) => {
    const dated: EarnedToDateInput = { ...p, asOf };
    const unticked = earnedToDateFor(dated);
    return splitAt?.(unticked, asOf)?.days ?? applyRounding(unticked, rounding.method, rounding.threshold, rounding.bands);
  };
  const unticked = earnedToDateFor(p);
  const split = splitAt?.(unticked, p.asOf) ?? null;
  const raw = split?.raw ?? unticked;
  const figure = at(p.asOf);
  const end = leaveCycleEnd(p.cycleStart);
  const [y, m, d] = p.asOf.split('-').map(Number);
  for (let i = 1; i <= 366; i += 1) {
    const day = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    if (day > end) break;
    if (at(day) > figure) return { raw, figure, nextChangeOn: day, ...(split ? { split } : {}) };
  }
  return { raw, figure, nextChangeOn: null, ...(split ? { split } : {}) };
}

/** 7ee0135e revision 3 — one part of a split leave year: which table, for which of its days, and what it gives. */
export type EntitlementSplitPart = {
  /** `kept`: the table of the Job Grade the employee came from. `current`: the table of today's Job Grade. */
  table: 'kept' | 'current';
  from: string;
  to: string;
  /** That table's own yearly figure. */
  annualDays: number;
  /** What this part of the year gives, before rounding. The parts add up to the split's `raw`. */
  days: number;
};
export type EntitlementSplit = {
  /** The figure after the leave type's rounding and the legal minimum; a maximum balance is still the caller's. */
  days: number;
  raw: number;
  parts: EntitlementSplitPart[];
  legalMinimumUsed: boolean;
  /** The yearly figure of today's Job Grade's table, also where no part is on it yet. */
  currentDays: number;
};

/**
 * 7ee0135e revision 3 — THE LEAVE BENEFIT DATE: the one place its arithmetic is written (ADR 2026-12-26).
 *
 * An employee moved from one Job Grade to another. WITHOUT a benefit date the new grade's entitlement table counts for the
 * whole leave year whatever the day of the move. That is unchanged, and `untickedRaw` holds it: the figure the calling
 * engine worked out exactly as it always has. WITH one, the table of the grade they came from counts until the day before
 * `benefitOn`, and today's grade's table counts from it.
 *
 * ONE FORMULA FOR EVERY EARNING METHOD: the unticked figure, less what today's table gives for the days before the date,
 * plus what the kept table gives for the same days. "What a table gives for the days before the date" (`before`) is asked
 * of the arithmetic the engines already have:
 *  · Leave earned through the year: `earnedToDateFor` on the last of those days. Monthly and quarterly accrual
 *    count whole periods, so the period holding the date is on today's table; Daily Accrual uses the exact day.
 *  · Annual Leave given up front, and Yearly Accrual on the last day of the year: a twelfth of the table for each entitled
 *    month before the month of the date, the measure a joiner's first year already uses.
 *  · The Anniversary to Calendar first year is counted in days: `a2cFirstYearEntitledToDate` up to that day.
 *  · Every other leave type is given in full, so its figure steps from one table to the other on the date.
 *  · A year that HR's ticks cut (80f9d462, `share`) is counted in days on both tables, from the first day of the part to the
 *    last, so the date and the part never take the same days off twice.
 * So two tables with the same days give the unticked figure by construction: the same number is taken off and put back.
 *
 * Rounded ONCE, on the sum. Then the LEGAL MINIMUM (Annual, Medical and Hospitalisation Leave): the split never takes the
 * figure below what a table holding exactly the minimum would give on the same day, nor below the unticked figure where that
 * is already lower. It is therefore never the reason a figure is above the unticked one.
 *
 * Pure: no read, no clock, no table lookup.
 */
export function splitEntitlement(
  p: Omit<EarnedToDateInput, 'annualDays'> & {
    /** The leave year is counted in parts: Annual Leave, whatever its method, and every type that earns over the year
     *  (`creditRunCovers`, lib/leave-earning.ts). Any other type is given in full and steps on the date. */
    annual: boolean;
    /** The engine's own figure before rounding, with today's grade's table for the whole year. */
    untickedRaw: number;
    /** The yearly figures of today's grade's table and of the kept one, at the same length of service. */
    currentDays: number;
    keptDays: number;
    benefitOn: string;
    rounding: ReturnType<typeof creditRoundingFor>;
    /** The country's yearly minimum for this leave type at this length of service; null = none applies. */
    legalMinimumDays: number | null;
  },
): EntitlementSplit {
  const { method, cycleStart, hiredOn, asOf, benefitOn, currentDays, keptDays, untickedRaw } = p;
  const typeCode = p.typeCode ?? '';
  const serviceEnd = p.serviceEnd ?? null;
  const round = (raw: number) => applyRounding(raw, p.rounding.method, p.rounding.threshold, p.rounding.bands);
  const cycleEnd = leaveCycleEnd(cycleStart);
  const unticked = round(untickedRaw);

  const upFront = !isEarnedMethod(method);
  // 80f9d462 — a rule of the leave type decides the part of the year, so the shapes before it do not.
  const share = p.share ?? null;
  const cut = share !== null && (share.joinerPart || share.leaverPart) && !(share.joinedBeforeRules && !share.leaverPart) ? share : null;
  const joinedThisYear = (share === null || share.joinedBeforeRules) && (upFront || p.leaveCycle !== 'anniversary') && hiredOn >= cycleStart;
  // The shapes the engines give a figure, for ONE table of `annualDays` counting the whole year.
  const earned = (annualDays: number, day: string) => {
    const input: EarnedToDateInput = {
      method, accrualDay: p.accrualDay, annualDays, cycleStart, hiredOn, leaveCycle: p.leaveCycle, asOf: day,
      typeCode, yearCycleOverride: p.yearCycleOverride, serviceEnd, share,
    };
    return earnedToDateFor(input);
  };
  const a2cFirstYear = upFront || method === YEARLY_END_ACCRUAL_METHOD
    ? joinedThisYear && hireYearGrantShape({ typeCode, yearCycleOverride: p.yearCycleOverride, hiredOn }) === 'a2c_up_front'
    : a2cFirstYearGrantApplies(p.yearCycleOverride, typeCode, hiredOn, asOf, method);
  const wholeYear = (annualDays: number) => {
    if (!upFront && !(a2cFirstYear && method !== YEARLY_END_ACCRUAL_METHOD)) return earned(annualDays, asOf);
    if (share) return leaveYearShareDays(share, annualDays);
    if (a2cFirstYear) return a2cFirstYearEntitledToDate(hiredOn, asOf, annualDays, serviceEnd);
    return joinedThisYear
      ? hireYearGrantDays({ days: annualDays, typeCode, yearCycleOverride: p.yearCycleOverride, hiredOn, serviceEnd })
      : annualDays;
  };

  // `opens`: the first day today's table counts. `from`: the first day this leave year counts for this employee.
  let opens = benefitOn;
  let from = cycleStart;
  let before: (annualDays: number) => number;
  if (!p.annual || (upFront && benefitOn > cycleEnd)) {
    before = (annualDays) => (asOf < benefitOn ? wholeYear(annualDays) : 0);
  } else if (method === YEARLY_END_ACCRUAL_METHOD && asOf < cycleEnd) {
    before = () => 0; // Nothing is credited before the last day of the year, on either table.
  } else if (cut) {
    from = cut.from;
    const lastKept = dayBefore(opens);
    const end = cut.to < lastKept ? cut.to : lastKept;
    before = (annualDays) => proratedDays(annualDays, daysEmployedBetween(cut.from, end));
  } else if (a2cFirstYear) {
    from = hiredOn;
    const lastKept = dayBefore(opens);
    const end = serviceEnd !== null && serviceEnd < lastKept ? serviceEnd : lastKept;
    before = (annualDays) => a2cFirstYearEntitledToDate(hiredOn, asOf, annualDays, end);
  } else if (upFront || method === YEARLY_END_ACCRUAL_METHOD) {
    opens = `${benefitOn.slice(0, 7)}-01`;
    if (joinedThisYear) from = `${hiredOn.slice(0, 7)}-01`;
    const monthNumber = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
    const months = Math.max(0, Math.min(monthNumber(opens), monthNumber(cycleEnd) + 1) - monthNumber(from));
    before = (annualDays) => (annualDays / 12) * months;
  } else {
    if (method === 'earned_monthly') opens = `${benefitOn.slice(0, 7)}-01`;
    if (method === 'earned_quarterly') {
      const firstMonth = Math.floor((Number(benefitOn.slice(5, 7)) - 1) / 3) * 3 + 1;
      opens = `${benefitOn.slice(0, 4)}-${String(firstMonth).padStart(2, '0')}-01`;
    }
    from = earnedAccrualStart({ method, cycleStart, hiredOn, leaveCycle: p.leaveCycle });
    const lastKept = dayBefore(opens);
    before = (annualDays) => earned(annualDays, asOf < lastKept ? asOf : lastKept);
  }

  // The last day that counts: the end of the leave year, or before it for somebody who leaves.
  const countsUntil = cut !== null && cut.to < cycleEnd ? cut.to : cycleEnd;
  const current = (days: number, start: string): EntitlementSplitPart => ({ table: 'current', from: start, to: countsUntil, annualDays: currentDays, days });
  // Nothing of this leave year comes before the date, or the two tables say the same: the unticked figure, as it stands.
  if (keptDays === currentDays || opens <= from) {
    return { days: unticked, raw: untickedRaw, parts: [current(untickedRaw, from)], legalMinimumUsed: false, currentDays };
  }
  const keptShare = round2(before(keptDays));
  const raw = round2(untickedRaw - (before(currentDays) - before(keptDays)));
  const lastKept = dayBefore(opens);
  const parts: EntitlementSplitPart[] = [];
  if (p.annual || asOf < opens) parts.push({ table: 'kept', from, to: lastKept < countsUntil ? lastKept : countsUntil, annualDays: keptDays, days: keptShare });
  if (opens <= countsUntil && (p.annual || asOf >= opens)) parts.push(current(round2(raw - keptShare), opens));

  // Between the two tables' own figures, whatever a custom rounding table does to the sum.
  let days = round(raw);
  days = keptDays < currentDays ? Math.min(days, unticked) : Math.max(days, unticked);
  let legalMinimumUsed = false;
  if (p.legalMinimumDays !== null && p.legalMinimumDays > 0) {
    const minimum = Math.min(unticked, round(wholeYear(Math.min(currentDays, p.legalMinimumDays))));
    if (days < minimum) {
      days = minimum;
      legalMinimumUsed = true;
    }
  }
  return { days, raw, parts, legalMinimumUsed, currentDays };
}

/**
 * 7ee0135e revision 3 — the country pack's code for a leave type the law sets a minimum for, whatever the tenant calls it:
 * the pack answers by ANNUAL, SICK and HOSPITALIZATION, and a type coded AL is recorded as Annual Leave by its role. null =
 * no legal minimum. The role decides first and the seeded code after it, as everywhere (`leaveTypeIs`).
 */
export function legalMinimumLeaveCode(type: { role?: string | null; code?: string | null }): 'ANNUAL' | 'SICK' | 'HOSPITALIZATION' | null {
  if (leaveTypeIs(type, 'annual')) return 'ANNUAL';
  if (leaveTypeIs(type, 'sick')) return 'SICK';
  return leaveTypeIs(type, 'hospitalization') ? 'HOSPITALIZATION' : null;
}

/** The role that names each of those minimums again; 'other' has none. */
const MINIMUM_ROLE = { ANNUAL: 'annual', SICK: 'sick', HOSPITALIZATION: 'hospitalization', none: 'other' } as const;

/** 7ee0135e revision 3 — the yearly legal minimum a reader hands the split: the company's country pack, 0 without one. */
export const legalMinimumFor = (country: string | null | undefined) => (code: string, years: number): number =>
  packFor(country)?.leave.entitlement(code, years) ?? 0;

/**
 * 7ee0135e revision 3 — `splitEntitlement` for an engine that has just worked out its unticked figure: the kept table's band
 * composed by the same `composeEntitlement`, the type's own rounding (`creditRoundingFor`) and the country's minimum.
 *
 * null = there is nothing to split, and the engine goes on with its own figure untouched: no benefit date counts for this
 * employee, or one of the two grades has no table for this leave type ("not split").
 */
export function benefitDateSplit(
  p: Omit<EarnedToDateInput, 'annualDays' | 'method' | 'accrualDay' | 'typeCode'> & {
    kept: KeptTableBand | null;
    type: { role?: string | null; code?: string | null };
    /** Is this leave year counted in parts (`creditRunCovers`)? See `splitEntitlement`'s `annual`. */
    overYear: boolean;
    rules: LeaveTypeRules | null | undefined;
    policy: ResolvedPolicy | null | undefined;
    /** The country pack's yearly minimum, by its own leave code. */
    floor: (code: string, years: number) => number;
    years: number;
    untickedRaw: number;
    currentDays: number;
  },
): EntitlementSplit | null {
  if (!p.kept?.band || !p.policy) return null;
  const legalCode = legalMinimumLeaveCode(p.type);
  return splitEntitlement({
    annual: p.overYear,
    method: p.policy?.method,
    accrualDay: p.policy?.accrualDay ?? null,
    typeCode: p.type.code ?? '',
    cycleStart: p.cycleStart,
    hiredOn: p.hiredOn,
    leaveCycle: p.leaveCycle,
    asOf: p.asOf,
    yearCycleOverride: p.yearCycleOverride,
    serviceEnd: p.serviceEnd,
    share: p.share,
    untickedRaw: p.untickedRaw,
    currentDays: p.currentDays,
    keptDays: composeEntitlement({ floorDays: 0, templateBand: p.kept.band, rules: p.rules }).days,
    benefitOn: p.kept.benefitOn,
    rounding: creditRoundingFor(p.policy),
    legalMinimumDays: legalCode === null ? null : p.floor(legalCode, p.years),
  });
}

/** Leave Year Type override (feedback e1a51aea, extended by f3a64d90 → adcdf215): the LIVE per-type override
 *  values. 'a2a' and 'c2c' reuse the existing anniversary/calendar semantics; 'a2c' (Anniversary to Calendar)
 *  went live with f3a64d90 — its leave YEAR is the calendar year (see resolveLeaveYearCycle), and the ONLY
 *  novel behaviour is the HIRE-year ANNUAL up-front part-year entitlement (a2cFirstYearEntitledToDate).
 *  Migration 0310 widened the DB CHECK to match this set (defence-in-depth). */
export const LEAVE_YEAR_CYCLE_OVERRIDES = ['a2a', 'c2c', 'a2c', EVENT_CYCLE_OVERRIDE] as const;
export type LeaveYearCycleOverride = (typeof LEAVE_YEAR_CYCLE_OVERRIDES)[number];

/** Anniversary to Calendar (feedback f3a64d90): the raw stored override string. Deliberately NOT a third
 *  cycle token — a2c's leave YEAR is calendar (Jan-1 boundary, calendar carry/forfeit anchoring, full
 *  calendar grant from year two). Only the first-year ANNUAL proration rides this raw value. */
export const A2C_OVERRIDE = 'a2c';

/**
 * Leave Year Type override (feedback e1a51aea): resolve the EFFECTIVE cycle for one (leave type, company)
 * pair. A per-type override wins where set — 'a2a' maps to the existing 'anniversary' semantics, 'c2c' to
 * 'calendar' — and null/undefined (every pre-existing type) falls back to the company cycle exactly as
 * today, so behaviour is byte-identical until HR makes an explicit per-type choice. Every engine consumer
 * of company.leave_cycle in a per-type computation resolves through this ONE function (accrueEarnedLeave,
 * the two recalc kernels' callers, leaveEntitlementBreakdown) so the override cannot half-apply.
 *
 * Anniversary to Calendar (f3a64d90 → adcdf215) maps to 'calendar' — NOT a new third cycle. Its year runs
 * 1 Jan → 31 Dec like any calendar type; only the employee's FIRST (hire) year is prorated (join → 31 Dec)
 * and granted UP FRONT from the join date. Mapping it here keeps earnedCycleStart, the carry/forfeit
 * anchoring, openLeaveYear's year-two grant and every resolve call-site byte-identical, and gets
 * year-two-onward behaviour for free.
 */
export function resolveLeaveYearCycle(
  override: string | null | undefined,
  companyCycle: string | null | undefined,
): string | null | undefined {
  if (override === 'a2a') return 'anniversary';
  if (override === 'c2c' || override === A2C_OVERRIDE) return 'calendar';
  return companyCycle;
}

/**
 * Anniversary to Calendar — the ONE shared first-year kernel (feedback f3a64d90 → adcdf215). An employee
 * hired part-way through a year gets their full prorated part-year ANNUAL entitlement UP FRONT, available
 * from their join date, across their first, partial leave year (join date → 31 Dec of the hire year):
 *
 *     (annual entitlement ÷ 365) × days from join to 31 Dec     — the reporter's stated formula
 *
 * UP-FRONT (adcdf215): the value is INDEPENDENT of `asOf` for an active employee — the window end is
 * 31 Dec of the HIRE year, so a 2026-01-06 joiner sees 20/365 × 360 = 19.73 days immediately at hire,
 * not a sliver that builds day by day. `daysWorked` is INCLUSIVE of both endpoints (daysBetween is
 * exclusive-end, hence the +1). Year two onward is a plain calendar grant (see resolveLeaveYearCycle).
 *
 * `asOf` is STILL load-bearing, not vestigial: a pre-hire `asOf` floors the figure at 0 (the explicit
 * guard below — previously this floor was implemented THROUGH the window end, which the up-front switch
 * removed), and the upstream isA2cFirstYear check gates entry to this kernel by the hire-year window.
 *
 * LEAVER CAP (adcdf215): for a first-year employee who has LEFT, pass `serviceEnd` (their termination
 * date). The window end is then the EARLIER of 31 Dec and `serviceEnd`, so the figure prorates only to
 * their last working day and never inflates encashment / final pay with days they never served. When
 * `serviceEnd` is absent (a fresh, active hire) the end is 31 Dec — the full up-front figure.
 *
 * The min() CLAMP is mandatory, not cosmetic: a 366-day first year (a 1-Jan hire in a leap year) would
 * otherwise yield 20/365 × 366 = 20.05 — overshooting the annual entitlement. The /365 divisor stays per
 * the reporter's spec (it pins the 19.73 reference; a 6-Jan c2c/calendar joiner month-prorates to 20.00
 * instead — the divergence is intentional), and the clamp guarantees the cap holds.
 *
 * `entitledDays` MUST be the FULLY RESOLVED entitlement (EA-1955 floor ∨ benefit-scheme band ∨ policy days
 * — i.e. the shared `entitledDays()` composition), never a raw policy number, so this path respects the
 * statutory floor and auto-linked scheme bands exactly like every other granting pathway. ONE helper is
 * consumed by the hire grant, the projection kernel and the a2c correction, so preview == commit.
 */
export function a2cFirstYearEntitledToDate(
  hiredOn: string,
  asOf: string,
  entitledDays: number,
  serviceEnd?: string | null,
): number {
  if (entitledDays <= 0) return 0;
  // Pre-hire floor (adcdf215): the up-front figure is only available from the join date onward. This is an
  // EXPLICIT guard now — the old build-up floored pre-hire implicitly, via a window end that tracked asOf
  // (asOf < dec31 ? asOf : dec31) so a pre-hire asOf produced daysWorked ≤ 0. The up-front window end no
  // longer tracks asOf, so the floor must be stated here.
  if (asOf < hiredOn) return 0;
  const dec31 = `${hiredOn.slice(0, 4)}-12-31`;
  // Active first-year employee ⇒ full part-year (join → 31 Dec) up front. A first-year LEAVER is capped at
  // their last day of service so the figure never over-grants days they never served.
  const end = serviceEnd != null && serviceEnd < dec31 ? serviceEnd : dec31;
  const daysWorked = daysBetween(hiredOn, end) + 1; // inclusive of both endpoints
  if (daysWorked <= 0) return 0;
  return round2(Math.min((entitledDays / 365) * daysWorked, entitledDays));
}

/**
 * 845903a3 (r313) — THE DISPLAYED ENTITLEMENT: the year's allowance for THIS employee, prorated when they
 * joined part way through the leave year, then rounded by the leave type's own ENTITLEMENT rounding rule.
 *
 * PURE, AND DISPLAY-ONLY BY CONSTRUCTION. It returns a figure and the working behind it. It writes
 * nothing and it is not consulted by any granting engine or by the projection kernel. The reporter's
 * requirement is the same statement from the other side: EARNED TO DATE MUST NOT CHANGE.
 *
 * a76bbe93 — UNCHANGED BY THAT ITEM, but its rounding columns are no longer display-only. The Entitlement
 * rounding trio now also rounds the days credited for leave given up front, so it rides
 * `leaveTypeRuleColumns` (`creditRoundingFor` decides which rule rounds which figure). This function still
 * reads exactly the same three columns, and an earned type's accrual still never reads them.
 *
 * THE ARITHMETIC IS `a2cFirstYearEntitledToDate`, NOT A COPY OF IT. That helper already computes
 * min((entitled / 365) x days-from-hire-to-31-Dec-inclusive, entitled) — the reporter's formula to the
 * decimal, including their 1 January case (365/365) and with a clamp that keeps a leap-year first year
 * from overshooting the annual figure. Restating it here would be a second definition of the one sum
 * this item exists to surface.
 *
 * ⚠️ THE GATE IS THE ROLE, NOT THE CODE, AND THAT DISTINCTION IS THE WHOLE FEATURE ON THIS TENANT.
 * `isA2cFirstYear` keys on the literal code 'ANNUAL'. Production's live Annual Leave is coded `AL`
 * ("*Annual Leave") — the seeded `ANNUAL` row is ARCHIVED — so gating on that helper would have shipped
 * a column that prorates nothing for the only type the reporter actually uses. `isEarnedAccrualType`
 * asks `leave_type.role` first and falls back to the seeded code, which is precisely the fix 65f466e2
 * made for the earned sweep after the same trap ("a tenant's own Annual Leave on a code the pack never
 * seeded could never accrue a day").
 *
 * `isA2cFirstYear` ITSELF STAYS UNTOUCHED. It decides HOW MANY DAYS PEOPLE RECEIVE; moving it to the
 * role moves day counts and is a separate, recorded change. This function decides only what a column
 * says, so it may use the better predicate without moving anybody's balance.
 *
 * ROUNDING IS APPLIED ONLY WHEN PRORATION HAPPENED. An entitlement taken straight from the table is the
 * number the administrator configured; a display rule has no business altering it, and the plan promised
 * in writing that an employee who joined in an earlier year sees nothing change but the column's name.
 */
export type DisplayEntitlement = {
  /** The table figure, before anything is done to it. Named as the reporter asked: never "entitlement". */
  annualEntitlementDays: number;
  prorated: boolean;
  /** Hire date through the end of the leave year, both ends included. null when no proration applies. */
  eligibleCalendarDays: number | null;
  /** The divisor. 365 per the reporter's spec and the kernel's own a2c helper. null when not prorated. */
  daysInLeaveYear: number | null;
  unroundedEntitlementDays: number;
  displayEntitlementDays: number;
  roundingApplied: boolean;
};

export function displayEntitlementFor(p: {
  type: { role?: string | null; code?: string | null };
  annualEntitlementDays: number;
  hiredOn: string;
  cycleStart: string;
  asOf: string;
  serviceEnd?: string | null;
  rounding?: { method?: string | null; threshold?: string | number | null; bands?: unknown } | null;
  /** 2e1666ba Part 2 — the type's RESOLVED earning method. Yearly Accrual credits a whole year's entitlement
   *  on each joining anniversary and never a part-year share, so its column is never prorated. Absent ⇒
   *  every other method, unchanged. */
  method?: string | null;
  /** 54667f1a — a type that is not Annual Leave and earns over the year (`earnsOverYear`, lib/leave-earning.ts): a joiner
   *  earns a part of the first calendar year, so the column shows that part. Its year-end method gives a joiner the whole
   *  year (`hireYearGrantDays`), and a leave year that starts in the hire month is whole, so neither is prorated. */
  earns?: { calendarYear: boolean };
  /** 80f9d462 — the part of the year a rule of the leave type leaves to this employee (`leaveYearShare`), as the engines ask
   *  it. null or absent: no rule counts, and the column is worked out as before. */
  share?: LeaveYearShare | null;
}): DisplayEntitlement {
  const annual = round2(p.annualEntitlementDays);
  const flat: DisplayEntitlement = {
    annualEntitlementDays: annual,
    prorated: false,
    eligibleCalendarDays: null,
    daysInLeaveYear: null,
    unroundedEntitlementDays: annual,
    displayEntitlementDays: annual,
    roundingApplied: false,
  };
  const share = shareShown(p.share);
  if (share) {
    if (annual <= 0 || !(share.joinerPart || share.leaverPart)) return flat;
    return proratedView(annual, leaveYearShareDays(share, annual), daysEmployedBetween(share.from, share.to), p.rounding);
  }
  // Given up front, only the tenant's Annual Leave prorates. SICK and HOSPITALIZATION are per-calendar-year entitlements
  // under EA-1955 s.60F and must reach a mid-year joiner IN FULL — day-slicing them would understate a
  // statutory floor, which is the same reason isA2cFirstYear carries an annual-only guard of its own.
  // 54667f1a: a type that EARNS over the year does so from the hire date, whatever kind of leave it is.
  const earnsPart = p.earns?.calendarYear === true && p.method !== YEARLY_END_ACCRUAL_METHOD;
  if (!isEarnedAccrualType(p.type) && !earnsPart) return flat;
  if (annual <= 0) return flat;
  if (p.method === YEARLY_ACCRUAL_METHOD) return flat;
  // Joined before this leave year opened ⇒ the whole year's allowance, untouched and unrounded.
  if (!(p.hiredOn > p.cycleStart)) return flat;

  // With a rule that leaves a leaver the whole year (`share`), the last day cuts nothing here either.
  const serviceEnd = p.share ? null : (p.serviceEnd ?? null);
  const unrounded = a2cFirstYearEntitledToDate(p.hiredOn, p.asOf, annual, serviceEnd);
  const yearEnd = `${p.hiredOn.slice(0, 4)}-12-31`;
  const end = serviceEnd !== null && serviceEnd < yearEnd ? serviceEnd : yearEnd;
  return proratedView(annual, unrounded, Math.max(0, daysBetween(p.hiredOn, end) + 1), p.rounding);
}

/** The column's figure for a part of the year, through the leave type's Entitlement rounding. */
function proratedView(
  annual: number,
  unrounded: number,
  eligibleCalendarDays: number,
  rounding: { method?: string | null; threshold?: string | number | null; bands?: unknown } | null | undefined,
): DisplayEntitlement {
  const rounded = round2(applyRounding(unrounded, rounding?.method ?? null, rounding?.threshold ?? null, rounding?.bands));
  return {
    annualEntitlementDays: annual,
    prorated: true,
    eligibleCalendarDays,
    daysInLeaveYear: 365,
    unroundedEntitlementDays: unrounded,
    displayEntitlementDays: rounded,
    roundingApplied: rounded !== unrounded,
  };
}

/** 80f9d462 — the share, where it is how the column's figure is reached. Not for somebody who joined before the first rule and
 *  keeps the year to its end: the column shows that first year the way it always has. */
const shareShown = (share: LeaveYearShare | null | undefined): LeaveYearShare | null =>
  share && !(share.joinedBeforeRules && !share.leaverPart) ? share : null;

/**
 * 7ee0135e revision 3 — THE DISPLAYED ENTITLEMENT OF A LEAVE YEAR A LEAVE BENEFIT DATE SPLITS: `displayEntitlementFor`'s
 * figure with part of the year on the table of the Job Grade the employee came from. The arithmetic is `splitEntitlement`'s,
 * asked for the whole leave year the way this column has always stated it:
 *  · a joiner's or a leaver's part of the year (`displayEntitlementFor`) is its calendar-day share, so the split counts calendar
 *    days too;
 *  · other Annual Leave, and any type that earns over the year, is the year's figure under the type's own earning method,
 *    i.e. on the last day of the leave year;
 *  · every other type is given in full and steps to today's grade's table on the date, unrounded as the column shows it.
 *
 * null = nothing to add: no benefit date counts, the earlier grade has no table for the type, or no day of this year is on
 * the earlier table. The caller then shows the view exactly as it is.
 */
export function displayEntitlementSplit(
  view: DisplayEntitlement,
  p: {
    kept: KeptTableBand | null;
    type: LeaveEarningRow & LeaveTypeRules;
    policy: ResolvedPolicy | null;
    /** The country pack's yearly minimum, by its own leave code. */
    floor: (code: string, years: number) => number;
    years: number;
    hiredOn: string;
    cycleStart: string;
    leaveCycle: string | null | undefined;
    asOf: string;
    yearCycleOverride: string | null | undefined;
    serviceEnd: string | null;
    share?: LeaveYearShare | null;
  },
): { view: DisplayEntitlement; split: EntitlementSplit } | null {
  if (!p.kept?.band || !p.policy) return null;
  const overYear = creditRunCovers(p.type);
  const split = benefitDateSplit({
    kept: p.kept,
    // A joiner's part year is counted in calendar days, by the code of Annual Leave; the legal minimum stays the type's own.
    type: view.prorated ? { role: MINIMUM_ROLE[legalMinimumLeaveCode(p.type) ?? 'none'], code: 'ANNUAL' } : p.type,
    overYear,
    rules: p.type,
    policy: !overYear ? { ...p.policy, method: undefined, ...(view.prorated ? {} : { entitlementRoundingMethod: undefined }) }
      : view.prorated ? { ...p.policy, method: undefined } : p.policy,
    floor: p.floor,
    years: p.years,
    untickedRaw: view.unroundedEntitlementDays,
    currentDays: view.annualEntitlementDays,
    cycleStart: p.cycleStart,
    hiredOn: p.hiredOn,
    leaveCycle: view.prorated ? null : p.leaveCycle,
    asOf: overYear && !view.prorated ? leaveCycleEnd(p.cycleStart) : p.asOf,
    yearCycleOverride: view.prorated ? A2C_OVERRIDE : p.yearCycleOverride,
    serviceEnd: p.share ? null : p.serviceEnd,
    share: shareShown(p.share),
  });
  if (!split?.parts.some((part) => part.table === 'kept')) return null;
  return {
    view: { ...view, unroundedEntitlementDays: split.raw, displayEntitlementDays: split.days, roundingApplied: split.days !== split.raw },
    split,
  };
}

/**
 * r335 (6af80f5d) — THE DISPLAYED EARNED TO DATE: the cycle's accrual-class ledger sum, shown through the
 * leave type's own Rounding Method.
 *
 * ⚠️ DISPLAY-ONLY, AND THAT IS THE WHOLE POINT OF PUTTING IT HERE RATHER THAN IN THE LEDGER WALK. The
 * reporter's fault is that Employee Balances' "Earned to Date" column prints the raw running total while
 * the Explain panel, one click away, NAMES the rounding rule that is supposed to shape it
 * (`derivation.earned.rounding`, core/read.ts). The rule was reported and never applied; this closes that
 * asymmetry on the DISPLAY side only.
 *
 * WHY NOT ROUND THE LEDGER SUM ITSELF. `cycleAccrual` is one of the six buckets that TILE the ledger, and
 * `totalEntitlement = priorBalance + cycleAccrual + adjustments` is an identity, not an agreement (see
 * core/read.ts's reconciliation partition and RECONCILIATION_ADDENDS). Rounding the bucket re-prices the
 * identity: `broughtForward + earned + adjustments − forfeited − taken` would stop equalling `balance`,
 * and the Explain panel's column would stop closing onto Available Balance — the one property 1f6fd6d8,
 * 0315dac7 and r285 each exist to protect. So the BALANCE stays exact (11.18 earned ⇒ 6.18 remaining) and
 * only the figure a reader is shown under the column heading is rounded.
 *
 * WHY THE ENGINES' OWN ROUNDING DOES NOT ALREADY COVER THIS. b81d3c52 rounds at SOURCE in all four
 * granting engines, so a ledger written under a rounding rule already holds whole days. But
 * `accrueEarnedLeave` tops up by `toGrant = earnedToDate − already` and never posts a NEGATIVE top-up
 * (the forward-only contract documented at its `applyRounding` call): days credited BEFORE the rule was
 * configured are never clawed back. A type that earned 11.18 and then had a rounding table added keeps
 * 11.18 on the ledger for the rest of the cycle, and every ledger-derived screen prints it. That is the
 * production shape the reporter is looking at, and it can only be answered at the display layer.
 *
 * THE RULE IS THE ONE THAT ROUNDED THE CREDIT. This figure is what the granting engines credited, so it is
 * shaped by the rule those engines used, resolved once by `applyLeaveTypeRules` and picked by
 * `creditRoundingFor` (a76bbe93): `leave_type.rounding_*` for an earned (accrual) method, and
 * `leave_type.entitlement_rounding_*` for leave given up front. The caller (core/read.ts) passes that pick;
 * this function only applies it. Before a76bbe93 every type passed `rounding_*`; migration 9640 made the
 * up-front types' two rules identical before the pick changed, so no figure moved.
 *
 * NO `round2` WRAPPER, DELIBERATELY. Every branch of `applyRounding` that MOVES a value already returns
 * 2dp; the branches that do not move it return the value untouched. The input here is the r2-accumulated
 * ledger sum, i.e. already 2dp, so adding `round2` could only narrow a pass-through — and "No Rounding is
 * byte-identical to today" is an asserted requirement of this change, not a hope. `displayEntitlementFor`
 * wraps because ITS input (`a2cFirstYearEntitledToDate` over a raw template figure) can carry a third
 * decimal; this one cannot.
 */
export function displayEarnedToDateDays(
  exactEarned: number,
  rounding?: { method?: string | null; threshold?: string | number | null; bands?: unknown } | null,
): number {
  return applyRounding(exactEarned, rounding?.method ?? null, rounding?.threshold ?? null, rounding?.bands);
}

/** Anniversary to Calendar (f3a64d90): is this (type, employee, asOf) inside the ONE window where a2c
 *  behaves differently from a plain calendar type — the employee's HIRE year, on ANNUAL only?
 *
 *  The ANNUAL-only guard is statutory, not stylistic: SICK and HOSPITALIZATION (STANDING_LEAVE_CODES) are
 *  per-calendar-year entitlements under EA-1955 s.60F and must be granted IN FULL to a mid-year joiner —
 *  they are never day-sliced, even when a2c is configured on them. From the next 1 Jan the employee is on
 *  the ordinary calendar year (full grant at year-open), so the window is bounded to the hire year. */
export function isA2cFirstYear(
  override: string | null | undefined,
  typeCode: string,
  hiredOn: string,
  asOf: string,
): boolean {
  return (
    override === A2C_OVERRIDE &&
    typeCode === 'ANNUAL' &&
    hiredOn <= asOf &&
    hiredOn.slice(0, 4) === asOf.slice(0, 4)
  );
}

/**
 * r303 (31492f74) — WHICH of `hireYearGrantDays`' three branches applies, as a value, so the Leave Summary
 * explanation names the join-year rule the engine uses instead of restating its predicates. `hireYearGrantDays`
 * branches on THIS, so the sentence and the grant cannot describe different rules.
 */
export type HireYearGrantShape = 'a2c_up_front' | 'months_remaining' | 'full';
export function hireYearGrantShape(p: {
  typeCode: string;
  yearCycleOverride: string | null | undefined;
  hiredOn: string;
}): HireYearGrantShape {
  if (isA2cFirstYear(p.yearCycleOverride, p.typeCode, p.hiredOn, p.hiredOn)) return 'a2c_up_front';
  if (p.typeCode === 'ANNUAL') return 'months_remaining';
  return 'full';
}

/**
 * r193 — HOW A GRANT IS SHAPED IN THE EMPLOYEE'S HIRE YEAR, as ONE function two engines share.
 *
 * ⚠️ THIS EXISTS BECAUSE FAULT 2'S FIX WOULD OTHERWISE BREAK THE ONE-COMPOSITION INVARIANT. `openLeaveYear`
 * now reaches employments hired DURING the leave year (previously it could only ever see people hired
 * before it, so it never needed a first-year rule). The hire grant has always shaped a joiner's first year
 * — ANNUAL pro-rated by whole months remaining under s.60E practice, an a2c ANNUAL type granted its full
 * part-year up front, SICK / HOSPITALIZATION granted IN FULL because s.60F is a per-calendar-year
 * entitlement that is never day-sliced. Had the year-open handed a March joiner a full twelve months while
 * the hire grant and `projectExpectedEntitlement` both say ten, the very next profile save would post a
 * compensating adjustment clawing the difference back, and the employee would watch their balance drop for
 * no reason they could see. That is exactly the drift core/leave-generation.ts's header calls "the single
 * worst outcome available here".
 *
 * So the shaping was LIFTED out of `hireEmployee` verbatim and is called from both. Everything about it —
 * the months-remaining formula, the ANNUAL-only guard, the a2c branch — is unchanged; it simply has one
 * home now instead of one home and a copy waiting to be written.
 *
 * ANCHORED ON `hiredOn`, NEVER ON THE GRANT DATE. An employee hired in February whose entitlement table
 * only starts in August is granted ON 1 August but still shaped as an eleven-month first year, because
 * that is what the hire grant would have given them and what the recalc kernel projects for them. The
 * table's start date decides WHEN the days are posted; the join date decides HOW MANY.
 *
 * `serviceEnd` caps a first-year LEAVER's a2c figure at their last day of service (adcdf215). The hire
 * grant passes nothing (a fresh hire has not left); the year-open passes `terminatedOn`.
 */
export function hireYearGrantDays(p: {
  days: number;
  typeCode: string;
  yearCycleOverride: string | null | undefined;
  hiredOn: string;
  serviceEnd?: string | null;
}): number {
  const shape = hireYearGrantShape(p);
  if (shape === 'a2c_up_front') {
    return a2cFirstYearEntitledToDate(p.hiredOn, p.hiredOn, p.days, p.serviceEnd ?? null);
  }
  // s.60E practice: whole months remaining in the hire year, INCLUDING the month of hire.
  if (shape === 'months_remaining') {
    const month = Number(p.hiredOn.slice(5, 7));
    return Math.round(((p.days * (12 - (month - 1))) / 12) * 100) / 100;
  }
  // SICK / HOSPITALIZATION and every custom type: full grant. s.60F is per calendar year.
  return p.days;
}

/** 80f9d462 — the part of a leave year one employee gets, with how the year was shaped before the leave type had a rule. */
export type LeaveYearShare = LeaveYearShareRule & { typeCode: string; yearCycleOverride: string | null; hiredOn: string };

/**
 * 80f9d462 — WHICH PART OF THE LEAVE YEAR COUNTS FOR THIS EMPLOYEE, by the ticks New Joiners and Resignees of the leave type
 * (lib/leave-proration.ts). The one question every engine asks, before it falls back to `hireYearGrantDays`: the hire grant, the
 * year opening, Yearly Accrual on the last day of the year, the projection, and the screens that explain the figure.
 *
 * null: no rule counts, and the engine works the days out exactly as it did before migration 11170. That is everybody who joined
 * or whose last day was recorded before it, everybody who neither joined nor leaves this year, and every method under which
 * employees earn only while they are employed. With Yearly Accrual on the last day of the year only a joiner's rule counts.
 */
export function leaveYearShare(p: {
  type: { code: string; yearCycleOverride?: string | null };
  rules: LeaveTypeRules | null | undefined;
  method: string | null | undefined;
  employee: LeaveShareEmployee;
  /** The first day of the leave year. The ticks count in a calendar year: any other day answers null. */
  yearStart: string;
}): LeaveYearShare | null {
  if (!p.yearStart.endsWith('-01-01') || !prorationMethodApplies(p.method)) return null;
  const before = { typeCode: p.type.code, yearCycleOverride: p.type.yearCycleOverride ?? null, hiredOn: p.employee.hiredOn };
  const rule = leaveYearShareRule({
    rules: p.rules?.prorationRules ?? [],
    employee: p.employee,
    yearStart: p.yearStart,
    recalculatesOnA2c: isA2cFirstYear(before.yearCycleOverride, before.typeCode, before.hiredOn, before.hiredOn),
    beforeRulesFrom: hireYearGrantShape(before) === 'full' ? 'year' : 'hire',
    method: p.method,
  });
  return rule && { ...rule, ...before };
}

/** 80f9d462 — what `days` a year come to for that part, before rounding: the year's days, divided by 365, times the days employed. */
export function leaveYearShareDays(share: LeaveYearShare, days: number): number {
  const part = () => proratedDays(days, daysEmployedBetween(share.from, share.to));
  if (share.joinedBeforeRules) {
    // The first year as it was given then, and never more than that for the days up to the last one.
    const then = hireYearGrantDays({ days, typeCode: share.typeCode, yearCycleOverride: share.yearCycleOverride, hiredOn: share.hiredOn });
    return share.leaverPart ? Math.min(then, part()) : then;
  }
  return share.joinerPart || share.leaverPart ? part() : days;
}

/**
 * 80f9d462 — the last day of an employment and when it was recorded, for a statement over `employment` under its own name. The day
 * is payroll's (`payrollEmploymentEnd`, owner decision D3): the earlier of the termination date and the Resignation Date, and the
 * Last Working Day where both are empty. There is no second definition here.
 */
export const leaveEmploymentEndColumns = () => ({
  employmentEnd: sql<string | null>`(${payrollEmploymentEnd})::text`,
  endRecordedAt: employment.endRecordedAt,
});

/** 80f9d462 — the last day leave is given for: payroll's last day where it was recorded after migration 11170, and the termination
 *  date, as before, where it was recorded earlier. */
export function leaveServiceEnd(e: { terminatedOn?: string | null; employmentEnd?: string | null; endRecordedAt?: Date | string | null }): string | null {
  return e.endRecordedAt != null ? (e.employmentEnd ?? null) : (e.terminatedOn ?? null);
}

/** Anniversary to Calendar (f3a64d90): reason PREFIX stamped on the ledger rows reprojectA2cEntitlement
 *  posts. Two classes ride it — an ACCRUAL-class top-up/claw-down (so "YTD Entitled", which counts only
 *  entryType in ('accrual','in_lieu_accrual'), actually moves) and a compensating ADJUSTMENT that reverses
 *  the superseded system rows so Balance/Available net to the same figure. Both are read back on the next
 *  run, which is exactly what makes the correction idempotent. */
export const A2C_RECALC_REASON_PREFIX = 'sys:a2c_recalc';

// ── Grade-based policy resolution (ADR-0041 / 2E) — extracted to ./leave-compute (RSC-safe pure module,
// see its header) and re-exported below via the `export {` block near the top of this file's imports so
// every existing caller/test keeps importing GradePolicyRow / resolveGradePolicy / carryEnabled / etc. from
// '@/core/leave' unchanged. Leave Entitlement Rules Engine (feedback a0228655) added serviceBands +
// bandDaysFor + previewEntitlement there and made resolveGradePolicy's serviceYears param required.

// ── Run Earned Accrual — scope + preview (feedback 2c7c6385) ────────────────────────────────────────
/** One grouped row of the "Run Earned Accrual" preview/summary table — Company × Grade × Leave Type.
 *  `entitlementGenerated` is the Σ of the actual per-employee top-ups (`toGrant`) for the group, so the
 *  preview (dryRun) and the real commit produce IDENTICAL numbers (they share one computation pass). */
export type EarnedAccrualGroup = {
  companyId: string;
  companyName: string;
  gradeId: string | null;
  gradeName: string | null;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  /** Distinct active employees in this Company×Grade whose resolved policy for the type is earned. */
  employeeCount: number;
  /** The accrual leave year (asOf's year) — the "Accrual Period" column. */
  accrualPeriod: number;
  /** 'earned_monthly' | 'earned_quarterly' — the resolved accrual method for the group. */
  method: string;
  /** Σ of per-employee `toGrant` (days) for the group. */
  entitlementGenerated: number;
};
/**
 * feedback cf9dcb98 (r285) — WHY THE PREVIEW CAME BACK WITH NOTHING, NAMED.
 *
 * ⚠️ THE MESSAGE IT REPLACES WAS TRUE AND USELESS. "No earned-accrual entitlement to generate for this
 * scope" is what HR saw after picking `AL` "*Annual Leave" on production; it cost them a day, because the
 * sentence is compatible with a broken engine, a mis-set date, a half-built configuration and an archived
 * leave type, and says which of the four it is for none of them. Every variant below NAMES the thing —
 * the type, the date, the country, the grade — for the same reason `lib/leave-config-health.ts` findings
 * do: a count tells an administrator that something is wrong, a name tells them where to go.
 *
 * ⚠️ IT IS COMPUTED HERE, IN THE ENGINE, AT THE EXIT IT EXPLAINS — never re-derived by a screen. Each
 * variant is emitted at the `return` whose condition produced it, out of the values that condition was
 * decided on, so a filter cannot be changed without the sentence that explains it moving too. A second
 * derivation in the page would be free to drift from the engine and would eventually describe a run the
 * engine did not do.
 *
 * ⚠️ AND IT NEVER MOVES A FIGURE. Every variant is reached only on a path that already returned an empty
 * breakdown; the counters feeding them are accumulators beside the engine's own branches. `granted`,
 * `forfeits` and every `entitlementGenerated` are byte-identical to what this engine produced before.
 *
 * In the order the engine decides them:
 *  • `type_not_swept`          the chosen type does not earn over the year (`creditRunCovers`, lib/leave-earning.ts):
 *                              it is not Annual Leave, and it is given up front, or its stored earned method is not in
 *                              use. 54667f1a replaced r299's "Annual Leave and nothing else". `sweptLeaveTypeNames` is
 *                              the tenant's ACTIVE types that the run does cover, Annual Leave among them.
 *  • `type_archived`           the chosen type is archived (reachable only from a stale screen — the
 *                              picker does not offer archived types, and deliberately must not).
 *  • `table_not_yet_in_force`  the type's entitlement table starts AFTER the as-at date. Names the date.
 *  • `no_entitlement_table`    the type has no entitlement table in force at the as-at date at all.
 *  • `type_not_earned`         the type grants its days rather than earning them (or its accrual method
 *                              has never been set), so an accrual run has nothing to post for it.
 *  • `no_employment_in_scope`  nobody in the chosen companies/grades was on the books at the as-at date.
 *  • `no_eligibility_match`    r209's second zero: tables exist for the type and NO eligibility rule points
 *                              any of these employees at one. A half-built configuration, not an empty one.
 *  • `country_pack_inactive`   every employment in scope sits in a country with no active localization pack.
 *  • `balance_frozen`          every (employee, type) pair is frozen for encashment (ADR-0069).
 */
export type EarnedAccrualEmptyReason =
  | { kind: 'type_not_swept'; leaveTypeNames: string[]; sweptLeaveTypeNames: string[] }
  | { kind: 'type_archived'; leaveTypeNames: string[] }
  | { kind: 'table_not_yet_in_force'; leaveTypeName: string; validFrom: string; asOf: string }
  | { kind: 'no_entitlement_table'; leaveTypeNames: string[]; asOf: string }
  | { kind: 'type_not_earned'; leaveTypeNames: string[] }
  | { kind: 'no_employment_in_scope'; asOf: string; scopeNames: string[] }
  | { kind: 'no_eligibility_match'; leaveTypeNames: string[] }
  | { kind: 'country_pack_inactive'; countries: string[] }
  | { kind: 'balance_frozen'; leaveTypeNames: string[] };

/**
 * An archived leave type the empty preview owes the reader a word about (feedback cf9dcb98, reason (d)).
 *
 * ⚠️ THIS IS THE CASE THAT COST A DAY. Archiving hides a leave type from every picker in the product,
 * including this one — correctly, because running an accrual into a type no other screen shows would be
 * worse — so an archived type is indistinguishable from a missing feature. Two shapes are reported:
 * an archived type whose NAME collides with one the scope asked for ("Annual Leave" vs "*Annual Leave"),
 * and an archived STANDING type with an earned method, which is a type this sweep would have covered had
 * it been active. Both are facts about the tenant, not guesses about intent: the sentence says the type is
 * archived and where to unarchive it, and proposes nothing about the data sitting under it.
 */
export type ArchivedLeaveTypeHint = { id: string; code: string; name: string };

export type EarnedAccrualResult = {
  granted: number;
  forfeits: number;
  breakdown: EarnedAccrualGroup[];
  /** Employments this sweep could not compute, and why — never a silent skip (slice 6). */
  packBlocked: PackBlockedEmployment[];
  /** feedback cf9dcb98 — the named reason, present ONLY when `breakdown` is empty. `null` when the engine
   *  cannot name one (e.g. the scope pointed at leave types that do not exist), and the screen then falls
   *  back to the flat sentence this type exists to replace. */
  emptyReason: EarnedAccrualEmptyReason | null;
  /** feedback cf9dcb98 — archived types worth naming beside an empty result. Computed ONLY on the empty
   *  path: it answers a question nobody asks about a preview that found something. */
  archivedHint: ArchivedLeaveTypeHint[];
  /** feedback cf9dcb98 — Σ of the accrual EARNED to `asOf` across the breakdown. `entitlementGenerated` is
   *  the OUTSTANDING REMAINDER of this figure, so `earnedToDateTotal > 0` with a zero total generated is
   *  the idempotency case (reason (c)): the accrual is already posted, and a re-run adds nothing. Without
   *  it a screen cannot tell that apart from "these employees have earned nothing yet". */
  earnedToDateTotal: number;
  /**
   * r301 (e5018593) — EVERY (employment, leave type) PAIR THIS RUN COUNTED, with what it topped up.
   *
   * Accumulated at exactly the line that counts a pair into its breakdown group, so it is the breakdown
   * unrolled rather than a second opinion about it: `pairs.length === Σ breakdown.employeeCount`, the pairs
   * with `days > 0` number `granted`, and their days sum to `Σ breakdown.entitlementGenerated`. `days` is
   * the top-up posted (or, on a dry run, that would be posted); 0 means the pair was reached and is already
   * up to date. A pair NOT in this list was not reached at all (no earned policy resolved for that
   * employee at `asOf`, a frozen balance, an inactive country pack).
   *
   * It exists for Generate Entitlement, which must say per employee whether the accrual it triggered
   * reached them — a question the grouped breakdown cannot answer. Empty on every empty-result exit.
   */
  pairs: EarnedAccrualPair[];
  /** dea9ee30 — the pairs whose carry into this leave year is still to be cut to its limit. Such a pair may have no days due, or no
   *  entitlement at all, and so not be in `pairs`. PRE-PASS ONLY. */
  forfeitPairs?: Pick<EarnedAccrualPair, 'employmentId' | 'leaveTypeId'>[];
};

/** r301 (e5018593) — one pair `accrueEarnedLeave` counted. See `EarnedAccrualResult.pairs`. */
export type EarnedAccrualPair = {
  employmentId: string;
  leaveTypeId: string;
  days: number;
  /** a4c7243d stage 3 — the earned-to-date figure this sweep compared the ledger with (after rounding and the
   *  maximum balance room). DRY RUN ONLY, display only: a real run never sets it, so nothing staged changes. */
  earnedToDate?: number;
  /** 790f6fbc — what `earnedToDate` was compared with: the entitlement already on the ledger for the whole leave cycle that
   *  holds the as-at date, later days included. `days` is the shortfall, never negative. DRY RUN ONLY, display only. */
  already?: number;
  /** 790f6fbc — how the figure came about, for the sentence under the preview's table. DRY RUN ONLY, display only. */
  working?: EarnedAccrualWorking;
  /** dea9ee30 — the last day of the leave year that holds the as-at date, for this pair. PRE-PASS ONLY. */
  cycleEnd?: string;
};

/** 790f6fbc — the numbers behind one pair's earned-to-date figure. */
export type EarnedAccrualWorking = {
  /** The earning method the engine used. */
  method: string;
  /** The first part year of an Anniversary to Calendar type is given at once (`a2cFirstYearGrantApplies`), so no month reduces it. */
  firstYearAtOnce: boolean;
  /** The full-year entitlement. */
  annualDays: number;
  /** Monthly and quarterly methods: the parts the year divides into, and how many are earned. Null for the others. */
  totalPeriods: number | null;
  periods: number | null;
  /** The figure before rounding and the maximum balance. */
  beforeLimits: number;
};

/**
 * feedback cf9dcb98 — "*Annual Leave" and "Annual Leave" are the same name to the person reading the
 * screen, and the whole point of the archived-twin hint is to connect the two. Case is folded and
 * punctuation, symbols and separators are dropped; letters and digits in ANY script survive, so a
 * Chinese or Tamil type name normalises to itself rather than to the empty string. An empty result never
 * matches anything — a type named only in punctuation must not collide with every other type.
 */
export function normaliseLeaveTypeName(name: string): string {
  return name.toLowerCase().replace(/[\p{P}\p{S}\p{Z}\s]+/gu, '');
}

/**
 * Leave Year → asOf mapping for the "Run Earned Accrual" scope selector (feedback 2c7c6385, product
 * decision 1). The engine derives the accrual cycle from `asOf.slice(0,4)`, so the chosen Leave Year must
 * map to an asOf INSIDE that year:
 *  • current year  → today (progressive, to-date accrual — identical to the bare button / monthly cron).
 *  • past year     → that year's 31-Dec (full historical cycle; idempotent, harmless if already run).
 *  • future year   → that year's 31-Dec (full-year projection — this is the "600 days = 50×12" case in the
 *                    spec: HR opens next year and generates its full entitlement ahead of time).
 * A naive min(today, {year}-12-31) would collapse a FUTURE year to today (→ the wrong year's cycle), so the
 * branch is by year comparison, not a numeric min. Exported for the scope test.
 */
export function asOfForLeaveYear(year: number, today: string): string {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  if (today < yearStart) return yearEnd; // future year → full-year projection
  if (today > yearEnd) return yearEnd; // past year → full cycle
  return today; // current year → to-date
}

/**
 * r301 (e5018593, parent hand-fix) — which (employment, leave type) pairs already hold ANY ledger row dated AFTER
 * `after`. A read the generation module needs and may not write itself (test/leave-generation.test.ts D forbids it
 * from touching the ledger at all): a PAST-year Generate uses it to hold back pairs whose following year has begun,
 * because the old year's missing days would land after that year's carry forfeit was fixed. Keys are
 * `${employmentId}|${leaveTypeId}`.
 */
export async function pairsWithLedgerRowsAfter(
  ctx: SessionContext,
  p: { employmentIds: string[]; leaveTypeIds: string[]; after: string },
): Promise<Set<string>> {
  if (p.employmentIds.length === 0 || p.leaveTypeIds.length === 0) return new Set();
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .selectDistinct({ employmentId: leaveLedger.employmentId, leaveTypeId: leaveLedger.leaveTypeId })
      .from(leaveLedger)
      .where(
        and(
          inArray(leaveLedger.employmentId, p.employmentIds),
          inArray(leaveLedger.leaveTypeId, p.leaveTypeIds),
          gt(leaveLedger.effectiveOn, p.after),
        ),
      );
    return new Set(rows.map((r) => `${r.employmentId}|${r.leaveTypeId}`));
  });
}

/**
 * 790f6fbc — which pairs' NEXT LEAVE YEAR HAS STARTED, for a run that works leave out for the day `asOf` in the past.
 *
 * Each pair has its own leave year (the type's own cycle, else the company's), so "the next year" is a different day for each
 * of them: a pair is returned when the leave year that holds `asOf` ended before `today` AND the ledger already has a row after
 * it. Days added to the ended year then would land after the carry into the next one was fixed, and get round its limit.
 * Two bounded statements for any number of employees; none on the ledger while no leave year has ended.
 * Keys are `${employmentId}|${leaveTypeId}`, as `pairsWithLedgerRowsAfter`.
 */
export async function pairsWithNextCycleStarted(
  ctx: SessionContext,
  p: { employmentIds: string[]; leaveTypeIds: string[]; asOf: string; today: string },
): Promise<Set<string>> {
  if (p.employmentIds.length === 0 || p.leaveTypeIds.length === 0 || p.asOf >= p.today) return new Set();
  return withTenant(ctx, async (tx) => {
    const types = await tx
      .select({ id: leaveType.id, yearCycleOverride: leaveType.yearCycleOverride })
      .from(leaveType)
      .where(inArray(leaveType.id, p.leaveTypeIds));
    const emps = await tx
      .select({ id: employment.id, hiredOn: employment.hiredOn, leaveCycle: company.leaveCycle })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(and(inArray(employment.id, p.employmentIds), lte(employment.hiredOn, p.asOf)));
    const endOf = new Map<string, string>();
    for (const e of emps) {
      for (const t of types) {
        const end = leaveCycleEnd(earnedCycleStart(e.hiredOn, p.asOf, resolveLeaveYearCycle(t.yearCycleOverride, e.leaveCycle)));
        if (end < p.today) endOf.set(`${e.id}|${t.id}`, end);
      }
    }
    if (endOf.size === 0) return new Set<string>();
    const last = await tx
      .select({ employmentId: leaveLedger.employmentId, leaveTypeId: leaveLedger.leaveTypeId, on: sql<string>`max(${leaveLedger.effectiveOn})::text` })
      .from(leaveLedger)
      .where(
        and(
          inArray(leaveLedger.employmentId, [...new Set([...endOf.keys()].map((k) => k.slice(0, 36)))]),
          inArray(leaveLedger.leaveTypeId, p.leaveTypeIds),
          gt(leaveLedger.effectiveOn, p.asOf),
        ),
      )
      .groupBy(leaveLedger.employmentId, leaveLedger.leaveTypeId);
    return new Set(last.map((r) => ({ key: `${r.employmentId}|${r.leaveTypeId}`, on: r.on })).filter((r) => r.on > (endOf.get(r.key) ?? '9999-12-31')).map((r) => r.key));
  });
}

/** dea9ee30 — the runs `daysNotAddedTx` makes, and only those. The accrual below takes the exclusive Access lock and the employees'
 * locks itself; an application holds the employee's lock and the SHARED Access lock, and two of them asking for the exclusive one would
 * wait for each other. Not exported, so no other path can run the accrual without its locks. */
type WithinInterval = {
  /** Days of the leave year that ended which a run that writes nothing has just been told of: they are part of what is carried. */
  priorDays: number;
  /** What the run cut from the carry. */
  cut: number;
};
const withinInterval = new WeakMap<LeaveCohortStepRun, WithinInterval>();
/** A leave year that ended this long ago is not added to any more: as long as the scheduler looks back (core/leave-entitlement-scheduler.ts). */
const YEAR_END_LOOK_BACK_DAYS = 35;
type DaysNotAdded = {
  /** By how much the balance is higher with them (a carry over its limit is cut in the same step, so it can be less than was earned). */
  days: number;
  /** The audit event of what was added. The caller writes it last: from there on the transaction holds the tenant's audit chain. */
  record: () => Promise<void>;
};
const NO_DAYS_WAITING: DaysNotAdded = { days: 0, record: async () => undefined };

/**
 * dea9ee30, D5 — DAYS EARNED AND NOT ADDED YET, for somebody whose balance does not cover an application. With Daily Accrual on a
 * schedule the days are added at month end; an employee who needs them earlier gets them at once. The engine is asked for this employee,
 * this leave type and today, and adds what Generate Entitlement would on this day: what is earned to date, less what the leave year holds.
 * So nothing is given twice, whatever adds next.
 *
 * `write` false works it out and writes nothing (a preview). `write` true needs the employee's lock, which the caller holds (the engine
 * checks), and is undone with the caller's transaction, so a refused application leaves no row.
 *
 *  · NOBODY EARNS AFTER THE LAST DAY OF SERVICE: the day asked for is never later.
 *  · THE LEAVE YEAR THAT ENDED COMES FIRST. If its last day was missed, those days would be lost once the new year has an entry
 *    (`pairsWithNextCycleStarted`), and the carry is worked out on them.
 *  · A CORRECTION THAT WAITS FOR HR'S REVIEW: the engine refuses, nothing is added, and the balance is judged as it stands.
 */
async function daysNotAddedTx(
  tx: Tx,
  ctx: SessionContext,
  p: { schedule: DailyLeaveSchedule | null | undefined; employmentId: string; today: string; write: boolean },
): Promise<DaysNotAdded> {
  if (!p.schedule) return NO_DAYS_WAITING;
  const { schedule, employmentId } = p, { leaveTypeId } = schedule;
  const [who] = await tx
    .select({ hiredOn: employment.hiredOn, terminatedOn: employment.terminatedOn, leaveCycle: company.leaveCycle, yearCycleOverride: leaveType.yearCycleOverride })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .innerJoin(leaveType, eq(leaveType.id, leaveTypeId))
    .where(eq(employment.id, employmentId))
    .limit(1);
  const today = who?.terminatedOn != null && who.terminatedOn < p.today ? who.terminatedOn : p.today;
  if (!who || who.hiredOn > today || dailyScheduleSince(schedule, who.hiredOn, today) === null) return NO_DAYS_WAITING;
  const added: Record<string, unknown>[] = [];
  const ask = async (asOf: string, priorDays: number): Promise<number> => {
    const run: LeaveCohortStepRun = { tx, onSummary: (payload) => { added.push(payload); } };
    const within: WithinInterval = { priorDays, cut: 0 };
    withinInterval.set(run, within);
    const { pairs } = await accrueEarnedLeave(ctx, { asOf, employmentIds: [employmentId], leaveTypeIds: [leaveTypeId], dryRun: !p.write }, run);
    return round2(pairs.reduce((sum, pair) => sum + pair.days, 0) - within.cut);
  };
  let days = 0;
  try {
    const lastDay = dayBefore(earnedCycleStart(who.hiredOn, today, resolveLeaveYearCycle(who.yearCycleOverride, who.leaveCycle)));
    const since = lastDay >= addCalendarDays(today, -YEAR_END_LOOK_BACK_DAYS) && who.hiredOn <= lastDay ? dailyScheduleSince(schedule, who.hiredOn, lastDay) : null;
    if (since !== null && todayInKualaLumpur(since) <= lastDay) {
      const [started] = await tx.select({ id: leaveLedger.id }).from(leaveLedger)
        .where(and(eq(leaveLedger.employmentId, employmentId), eq(leaveLedger.leaveTypeId, leaveTypeId), gt(leaveLedger.effectiveOn, lastDay))).limit(1);
      if (!started) days = await ask(lastDay, 0);
    }
    days = round2(days + await ask(today, p.write ? 0 : days));
  } catch (error) {
    if (!(error instanceof LeaveInformationCorrectionReviewError)) throw error;
  }
  return {
    days,
    record: async () => {
      for (const payload of added) {
        if (!payload.granted && !payload.forfeits) continue;
        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'leave-year', aggregateId: ctx.tenantId, eventType: 'leave.earned-accrual.run', actor: actorOf(ctx), payload });
      }
    },
  };
}

/** ADR-0040: top every earned policy up to the amount accrued by `asOf`. Idempotent — only the
 *  shortfall is written — so it is safe to run repeatedly (admin button + monthly cron, 2D-2).
 *  The cycle is per company (`leave_cycle`): calendar (1 Jan, joiners pro-rate from their join month)
 *  or anniversary (each employee's cycle anchored to their hire-month anniversary). Leave Year Type
 *  override (e1a51aea): a per-TYPE `year_cycle_override` ('a2a'/'c2c') wins over the company cycle for
 *  that type (resolveLeaveYearCycle); null keeps the company cycle. The full-cycle
 *  total equals max(EA-floor, policy days), so the statutory floor still holds.
 *
 *  Feedback 2c7c6385 (Run Earned Accrual button): the manual admin trigger now carries an optional SCOPE
 *  ({companyIds, gradeIds, leaveTypeIds}) and a `dryRun` flag, and returns a GROUPED breakdown accumulated
 *  in the SAME pass as the commit. When `dryRun` is set NOTHING is written (no ledger inserts, no event) —
 *  the returned breakdown/counters are exactly what a real run would produce, so the HR preview can never
 *  lie. Absent scope filters ⇒ "all" on that axis (byte-identical to the cron's unscoped run).
 *
 *  r301 (e5018593) — `employmentIds`, the EMPLOYEE axis, for Generate Entitlement, which accrues earned
 *  Annual Leave for exactly the employees it just generated for. ⚠️ IT IS THE ONE AXIS WHERE EMPTY DOES NOT
 *  MEAN "ALL". The other three read `[]` as no restriction because a person built that scope on a form and
 *  an empty picker means "every company". This one is built by a caller from a result set, and an empty
 *  result set means NOBODY — reading it as everyone is the trap core/leave-generation.ts documents at its
 *  own empty-target guard, where it once granted the whole tenant off criteria that matched no one. So:
 *  ABSENT (`undefined`) ⇒ unscoped, exactly as the manual screen and the monthly cron call it today;
 *  PRESENT AND EMPTY ⇒ no employment at all, reported as `no_employment_in_scope`. */
export async function accrueEarnedLeave(
  ctx: SessionContext,
  p: {
    asOf: string;
    companyIds?: string[];
    gradeIds?: string[];
    leaveTypeIds?: string[];
    /** r301 — `undefined` ⇒ every employment; `[]` ⇒ NONE. See the header. */
    employmentIds?: string[];
    dryRun?: boolean;
    /** a90db304 — the Generate Entitlement run these rows are written for, kept on each of them. It decides nothing. */
    generationRunId?: string;
    /** dea9ee30 — a DRY RUN that asks who has something due, as `openLeaveYear`'s. It also names the pairs a carry is due to be cut
     *  for (`forfeitPairs`) and the last day of each pair's leave year. Ignored without `dryRun`. */
    prePass?: boolean;
  },
  run?: LeaveCohortStepRun,
): Promise<EarnedAccrualResult> {
  const scopeCompanyIds = (p.companyIds ?? []).filter(Boolean);
  const scopeGradeIds = (p.gradeIds ?? []).filter(Boolean);
  const scopeTypeIds = (p.leaveTypeIds ?? []).filter(Boolean);
  // r301 — `null` is "no employee restriction"; an array, EMPTY INCLUDED, is the restriction. Filtering out
  // blanks can empty a list that was not empty, and that too must stay "nobody", never become "everyone".
  const scopeEmpIds: string[] | null = p.employmentIds === undefined ? null : p.employmentIds.filter(Boolean);
  const dryRun = p.dryRun === true;
  const prePass = dryRun && p.prePass === true;
  const generationRunId = p.generationRunId ?? null;
  const accrualPeriod = Number(p.asOf.slice(0, 4));
  p = { ...p, companyIds: p.companyIds?.slice(), gradeIds: p.gradeIds?.slice(), leaveTypeIds: p.leaveTypeIds?.slice(), employmentIds: p.employmentIds?.slice() };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  // The run's once-per-run reads, when the caller made them for this same date and type scope.
  const pre = run?.preload && run.preload.asOf === p.asOf && run.preload.leaveTypeIds.join(',') === scopeTypeIds.join(',') ? run.preload : undefined;
  const snapshot = dryRun && !run?.tx;
  // dea9ee30 — asked by `daysNotAddedTx` for one employee, inside the transaction of their application or its approval.
  const within = run && withinInterval.get(run);
  return withLeaveTx(ctx, run?.tx, async (tx): Promise<EarnedAccrualResult> => {
    if (!within) await lockLeaveCohortDependenciesTx(tx, ctx, { employmentIds: scopeEmpIds === null ? undefined : scopeEmpIds, companyIds: scopeCompanyIds, gradeIds: scopeGradeIds }, !dryRun, snapshot);
    // The caller's locks are the ones this run would take, and nothing is written without them.
    else if (!dryRun) assertLeaveDependenciesOwnedTx(tx, ctx.tenantId, scopeEmpIds ?? []);
    if (!pre?.periodChecked && !prePass) await assertInformationLeavePeriodTx(tx,p.asOf,{employmentIds:scopeEmpIds===null?undefined:scopeEmpIds,companyIds:scopeCompanyIds,gradeIds:scopeGradeIds});
    const yearStart = `${p.asOf.slice(0, 4)}-01-01`;

    // ── feedback cf9dcb98 — the empty-preview explanation. Everything below this comment runs ONLY where
    //    the engine is already returning nothing, and reads only what that exit decided on.
    //
    // ⚠️ THE ARCHIVED HINT IS TWO FACTS, NOT A GUESS. (1) an archived type whose NAME collides with one the
    // scope asked for — "Annual Leave" against the "*Annual Leave" HR could pick — and (2) an archived
    // type that earns over the year, which is a type this sweep would have covered were it not
    // archived. On the reporting account both point at the same row, which is the point: an archived leave
    // type is invisible on every screen in the product, so an empty result has to say the word out loud.
    // r299 (3de1453a), 54667f1a: (2) asks `creditRunCovers`, the same predicate as the filter below.
    const archivedHintFor = async (scopedNames: string[]): Promise<ArchivedLeaveTypeHint[]> => {
      const archived = await tx
        .select({
          id: leaveType.id,
          name: leaveType.name,
          accrualMethod: leaveType.accrualMethod,
          ...leaveEarningColumns,
        })
        .from(leaveType)
        .where(sql`${leaveType.archivedAt} is not null`);
      const wanted = new Set(scopedNames.map(normaliseLeaveTypeName).filter(Boolean));
      return archived
        .filter(
          (a) =>
            wanted.has(normaliseLeaveTypeName(a.name)) ||
            (creditRunCovers(a) && isEarnedMethod(a.accrualMethod)),
        )
        .map((a) => ({ id: a.id, code: a.code, name: a.name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    };
    /** Every empty return goes through here, so a new exit cannot ship without deciding what it says. */
    const emptyResult = async (
      emptyReason: EarnedAccrualEmptyReason | null,
      scopedNames: string[],
    ): Promise<EarnedAccrualResult> => ({
      granted: 0,
      forfeits: 0,
      breakdown: [],
      packBlocked: [],
      emptyReason,
      archivedHint: await archivedHintFor(scopedNames),
      earnedToDateTotal: 0,
      pairs: [],
    });

    // WHICH TYPES THIS SWEEP TOUCHES AT ALL: Annual Leave, and every type that earns over the year (54667f1a). In memory, over
    // the active (and scoped) rows: `creditRunCovers` (lib/leave-earning.ts) is ONE function shared with every screen that
    // describes this sweep, and a second spelling of it in SQL is the drift r288 and r293 each paid for. `leave_type` is a
    // small per-tenant table, so reading its active rows costs nothing measurable.
    const activeTypes = pre?.activeTypes ?? await readEarnedAccrualActiveTypesTx(tx, scopeTypeIds);
    const types = activeTypes.filter((t) => creditRunCovers(t));
    const typeIds = types.map((t) => t.id);
    if (typeIds.length === 0) {
      // feedback cf9dcb98 — EXIT 1, AND THE ONE THE REPORTER HIT. Nothing the scope asked for survived the
      // `creditRunCovers AND archived_at IS NULL` filter above, so this run was over before it read an
      // employment. Re-ask for the SAME rows without that filter — the only way to name what was declined —
      // and say which half of the filter declined it. Unscoped, "the same rows" are the types it covers,
      // archived ones included, which is what lets an archived Annual Leave be named.
      const declined = (
        await tx
          .select({
            id: leaveType.id,
            name: leaveType.name,
            archivedAt: leaveType.archivedAt,
            accrualMethod: leaveType.accrualMethod,
            ...leaveEarningColumns,
          })
          .from(leaveType)
          .where(scopeTypeIds.length ? inArray(leaveType.id, scopeTypeIds) : undefined)
      ).filter((d) => scopeTypeIds.length > 0 || creditRunCovers(d));
      const scopedNames = declined.map((d) => d.name);
      const notSwept = declined.filter((d) => !d.archivedAt && !creditRunCovers(d));
      const archivedPick = declined.filter((d) => d.archivedAt);
      if (notSwept.length) {
        // ⚠️ NAME WHAT *IS* SWEPT TOO. "Medical Leave is not accrued here" leaves the reader asking what is;
        // "Earned Accrual works on *Annual Leave and Study Leave" is the sentence that ends the search.
        // Read from the tenant's own rows, never hardcoded — a type carries whatever name the tenant
        // gave it. Same predicate, same active-only filter as the sweep itself.
        const swept = (
          await tx
            .select({ name: leaveType.name, accrualMethod: leaveType.accrualMethod, ...leaveEarningColumns })
            .from(leaveType)
            .where(isNull(leaveType.archivedAt))
        ).filter((s) => creditRunCovers(s));
        return emptyResult(
          {
            kind: 'type_not_swept',
            leaveTypeNames: notSwept.map((d) => d.name).sort((a, b) => a.localeCompare(b)),
            sweptLeaveTypeNames: swept.map((s) => s.name).sort((a, b) => a.localeCompare(b)),
          },
          scopedNames,
        );
      }
      if (archivedPick.length) {
        return emptyResult(
          { kind: 'type_archived', leaveTypeNames: archivedPick.map((d) => d.name).sort((a, b) => a.localeCompare(b)) },
          scopedNames,
        );
      }
      // Nothing to name — a scope pointing at ids this tenant does not have. The flat sentence is the
      // honest answer here, and it is why `emptyReason` is nullable rather than exhaustive.
      return emptyResult(null, scopedNames);
    }

    // WHICH TYPES DOES THIS SWEEP TOUCH — configuration first, then earning method.
    //
    // 6e9a126e release three replaced the configuration half. It used to be "the type has an ACTIVE
    // leave_policy row at `asOf`", and the earning method was read from that row for a type step 1
    // (9816a5ad) had never backfilled. Neither survives: there are no policy rows, so a type's earning
    // method now comes from the LEAVE TYPE and from nowhere else, and "is anything configured" is answered
    // by an entitlement_template version in force at `asOf`.
    //
    // The membership test is deliberately KEPT — a type with nothing configured has no days to accrue and
    // was never swept here. It also decides which ledger rows are read back as "already accrued", so
    // widening it would have this sweep reasoning about a type it must not touch.
    const templateConfigured = pre?.templateConfigured ?? await leaveTypeIdsWithTemplatesAt(tx, p.asOf);
    const earnedTypeIds = earnedAccrualTypeIdsOf(types, templateConfigured);
    if (earnedTypeIds.length === 0) {
      // feedback cf9dcb98 — EXIT 2, partitioned by the SAME three conditions the filter above applies, in
      // the same order, so the sentence and the gate can never disagree about which one bit.
      const scopedNames = types.map((t) => t.name);
      const noTable = types.filter((t) => !templateConfigured.has(t.id));
      const notEarned = types.filter(
        (t) => templateConfigured.has(t.id) && (isAccrualUnconfigured(t) || !isEarnedMethod(t.accrualMethod)),
      );
      if (noTable.length) {
        // ⚠️ THE DATE IS THE ANSWER, WHEN THERE IS ONE. A table written on 14 September is not in force on
        // an as-at date in a past leave year, and "no entitlement table" would send HR to build a second
        // one on top of the table they already wrote. Ask for the earliest version that starts AFTER the
        // as-at date and name that day instead; only where there is no such version is the table genuinely
        // absent. Half-open [validFrom, validTo) throughout, as everywhere else in the template layer.
        const upcoming = await tx
          .select({ leaveTypeId: entitlementTemplate.leaveTypeId, validFrom: entitlementTemplate.validFrom })
          .from(entitlementTemplate)
          .where(
            and(
              inArray(entitlementTemplate.leaveTypeId, noTable.map((t) => t.id)),
              gt(entitlementTemplate.validFrom, p.asOf),
            ),
          )
          .orderBy(asc(entitlementTemplate.validFrom), asc(entitlementTemplate.leaveTypeId));
        const first = upcoming[0];
        if (first) {
          return emptyResult(
            {
              kind: 'table_not_yet_in_force',
              leaveTypeName: types.find((t) => t.id === first.leaveTypeId)!.name,
              validFrom: first.validFrom,
              asOf: p.asOf,
            },
            scopedNames,
          );
        }
        return emptyResult(
          {
            kind: 'no_entitlement_table',
            leaveTypeNames: noTable.map((t) => t.name).sort((a, b) => a.localeCompare(b)),
            asOf: p.asOf,
          },
          scopedNames,
        );
      }
      return emptyResult(
        notEarned.length
          ? { kind: 'type_not_earned', leaveTypeNames: notEarned.map((t) => t.name).sort((a, b) => a.localeCompare(b)) }
          : null,
        scopedNames,
      );
    }
    /** The scoped types by their own names — the archived-twin hint's left-hand side at every later exit. */
    const scopedTypeNames = types.map((t) => t.name);

    const emps = await tx
      .select({
        employmentId: employment.id,
        hiredOn: employment.hiredOn,
        // d58bfa3f — needed to cap a first-year LEAVER's a2c figure at their last day of service, exactly
        // as projectExpectedEntitlement does. Without it the engine would over-grant days never served.
        terminatedOn: employment.terminatedOn,
        ...leaveEmploymentEndColumns(),
        country: company.country,
        leaveCycle: company.leaveCycle,
        gradeId: employment.gradeId,
        companyId: employment.companyId,
        companyName: company.legalName,
      })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(
        and(
          lte(employment.hiredOn, p.asOf),
          or(isNull(employment.terminatedOn), gte(employment.terminatedOn, yearStart)),
          // Scope filters (feedback 2c7c6385). Empty axis ⇒ all (matches countEmployeesInScope).
          scopeCompanyIds.length ? inArray(employment.companyId, scopeCompanyIds) : undefined,
          scopeGradeIds.length ? inArray(employment.gradeId, scopeGradeIds) : undefined,
          // r301 — the employee axis. An EMPTY list is `false`, never omitted: see this function's header.
          scopeEmpIds === null ? undefined : scopeEmpIds.length ? inArray(employment.id, scopeEmpIds) : sql`false`,
        ),
      );
    if (emps.length === 0) {
      // feedback cf9dcb98 — EXIT 3. The configuration is fine and the POPULATION is empty: nobody the
      // company/grade scope names was on the books at the as-at date. Name the companies and grades that
      // were asked for, because "this scope" is precisely the thing the old sentence would not say.
      const scopeNames: string[] = [];
      if (scopeCompanyIds.length) {
        const rows = await tx
          .select({ name: company.legalName })
          .from(company)
          .where(inArray(company.id, scopeCompanyIds));
        scopeNames.push(...rows.map((r) => r.name));
      }
      if (scopeGradeIds.length) {
        const rows = await tx
          .select({ name: jobGrade.name })
          .from(jobGrade)
          .where(inArray(jobGrade.id, scopeGradeIds));
        scopeNames.push(...rows.map((r) => r.name));
      }
      // r301 — and the employees asked for, by name, for the same reason. Nothing to read for an empty list.
      if (scopeEmpIds?.length) {
        const rows = await tx
          .select({ name: person.fullName })
          .from(employment)
          .innerJoin(person, eq(person.id, employment.personId))
          .where(inArray(employment.id, scopeEmpIds));
        scopeNames.push(...rows.map((r) => r.name));
      }
      return emptyResult(
        { kind: 'no_employment_in_scope', asOf: p.asOf, scopeNames: scopeNames.sort((a, b) => a.localeCompare(b)) },
        scopedTypeNames,
      );
    }
    const empIds = emps.map((e) => e.employmentId);

    // 6e9a126e — the entitlement TEMPLATE layer for the earned types, resolved at the RUN date. `p.asOf`
    // dates the same question `templateConfigured` above asked, so both answer for the same moment. The
    // BAND is still picked per (employee, type) at that pair's own cycle-start service length, below —
    // dating the eligibility and dating the band are different questions and only the first one is `asOf`.
    // A run's preloaded resolver was built for every employee it may reach and the same earned types: each
    // employee's band depends only on that employee and the configuration, so it answers exactly as this one.
    const templates = pre?.resolver ?? await buildTemplateEntitlementResolver(tx, {
      employmentIds: empIds,
      leaveTypeIds: earnedTypeIds,
      asOf: p.asOf,
    });

    // 54667f1a — the types of this run that are not Annual Leave. Empty for an account whose other types are all given up front,
    // and then nothing below differs from the run as it was: not a statement, not a row, not a figure.
    const otherEarning = new Map(types.filter((t) => earnedTypeIds.includes(t.id) && !isEarnedAccrualType(t)).map((t) => [t.id, t] as const));
    // Who the type is for, by the conditions the year opening asks (508d3acd, 73ddd5a1). Annual Leave has never asked them here.
    const identityBy = [...otherEarning.values()].some((t) => t.eligibility != null) ? await readIdentityFactsTx(tx, empIds) : null;

    // Grade-name lookup for the grouped preview breakdown (feedback 2c7c6385). A null gradeId row is the
    // ungraded/company-default bucket — no jobGrade name.
    const gradeNameById = new Map<string, string>();
    const distinctGradeIds = [...new Set(emps.map((e) => e.gradeId).filter((g): g is string => !!g))];
    if (distinctGradeIds.length) {
      const gradeRows = await tx
        .select({ id: jobGrade.id, name: jobGrade.name })
        .from(jobGrade)
        .where(inArray(jobGrade.id, distinctGradeIds));
      for (const g of gradeRows) gradeNameById.set(g.id, g.name);
    }
    // Grouped breakdown accumulator, keyed company|grade|type — filled in the SAME pass as the commit so
    // the dryRun preview and the real run are guaranteed to report identical numbers (preview-must-not-lie).
    const groupBy = new Map<
      string,
      { companyId: string; companyName: string; gradeId: string | null; leaveTypeId: string; method: string; count: number; entitlementGenerated: number }
    >();

    // 2D-2: the cycle start varies per employee (calendar = yearStart; anniversary = their hire-month
    // anniversary), so we can't sum "already accrued this cycle" in SQL with one bound. Fetch the
    // trailing ~12 months of accrual rows (covers any cycle start) and sum per employee in JS below.
    //
    // c8052ae3 — BOUNDED AT THE TOP TOO, the exact mirror of `accrualFrom`, for the same reason the
    // profile recalc now is (see `leaveCycleEnd`): the current cycle can end no later than one year
    // after asOf's month-start, so anything beyond `accrualTo` is a FUTURE leave year's grant and was
    // never this cycle's business. Here the defect is quiet rather than loud — `toGrant > 0` means a
    // future-dated grant could only ever SUPPRESS the monthly top-up, so an employee with next year's
    // entitlement already written would silently stop earning this year rather than go negative.
    const accrualFrom = `${Number(p.asOf.slice(0, 4)) - 1}-${p.asOf.slice(5, 7)}-01`;
    const accrualTo = `${Number(p.asOf.slice(0, 4)) + 1}-${p.asOf.slice(5, 7)}-01`;
    const accrualRows = await tx
      .select({
        employmentId: leaveLedger.employmentId,
        leaveTypeId: leaveLedger.leaveTypeId,
        days: leaveLedger.days,
        effectiveOn: leaveLedger.effectiveOn,
        createdAt: leaveLedger.createdAt,
      })
      .from(leaveLedger)
      .where(
        and(
          inArray(leaveLedger.employmentId, empIds),
          inArray(leaveLedger.leaveTypeId, earnedTypeIds),
          // Feedback 49809272 + R45 7527ea5f: the `already` sum must ALSO see the compensating
          // `sys:policy_recalc:*` / `sys:profile_recalc:*` adjustments a policy correction or a profile-change
          // recalc posts mid-cycle (reprojectEntitlementForPolicy / reprojectEntitlementForEmployment) —
          // otherwise this top-up would re-grant the same delta on top of the recalc credit. No pre-existing
          // row carries either reason, so behaviour is byte-identical for tenants that never recalc'd.
          // r389 (62a1bec1): the SAME predicate, now named once and shared with the reprojection and the
          // read model (`entitlementGrantedRowCond`) — the identical SQL it spelled out here by hand.
          entitlementGrantedRowCond(),
          // 54667f1a: from 1 January where a type that is not Annual Leave earns (`daysGivenBeforeEarning`).
          gte(leaveLedger.effectiveOn, otherEarning.size ? `${accrualFrom.slice(0, 4)}-01-01` : accrualFrom),
          lte(leaveLedger.effectiveOn, accrualTo),
        ),
      );
    const accrualRowsBy = new Map<string, GivenDays[]>();
    for (const r of accrualRows) {
      const k = `${r.employmentId}|${r.leaveTypeId}`;
      const row = { days: Number(r.days), effectiveOn: r.effectiveOn, createdAt: r.createdAt };
      const arr = accrualRowsBy.get(k);
      if (arr) arr.push(row);
      else accrualRowsBy.set(k, [row]);
    }

    // 2D-3 (ADR-0040): cap carried-forward earned leave at the cycle boundary. openLeaveYear skips earned
    // types, so this is where their carry-forward cap lands. Group employees by their cycle start (≤12
    // distinct month-starts for anniversary, 1 for calendar) so the prior-cycle balance + the "already
    // forfeited this cycle" guard stay bounded queries, not one-per-employee.
    // Leave Year Type override (e1a51aea): the cycle start is now per (employee, TYPE) — a type-level
    // 'a2a'/'c2c' override wins over the company cycle (resolveLeaveYearCycle). An employee therefore
    // joins the group of EVERY distinct cycle start their earned types resolve to (at most two: the
    // calendar year-open + their hire-month anniversary), and the prior-balance / boundary-forfeit maps
    // are keyed cs|emp|type so two windows for the same (emp, type-set) can never clobber each other.
    // Types without an override keep resolving to the company cycle — byte-identical grouping to before.
    const earnedTypes = types.filter((t) => earnedTypeIds.includes(t.id));
    const cycleFor = (typeId: string, companyCycle: string | null) =>
      resolveLeaveYearCycle(earnedTypes.find((t) => t.id === typeId)?.yearCycleOverride, companyCycle);
    const byCycleStart = new Map<string, string[]>();
    for (const e of emps) {
      const csSet = new Set(
        earnedTypes.map((t) => earnedCycleStart(e.hiredOn, p.asOf, resolveLeaveYearCycle(t.yearCycleOverride, e.leaveCycle))),
      );
      for (const cs of csSet) {
        const arr = byCycleStart.get(cs);
        if (arr) arr.push(e.employmentId);
        else byCycleStart.set(cs, [e.employmentId]);
      }
    }
    const priorBalanceBy = new Map<string, number>(); // cs|emp|type -> balance carried into that cycle window
    const forfeited = new Set<string>(); // cs|emp|type that already has a boundary forfeit at that cycle start
    for (const [cs, ids] of byCycleStart) {
      const prior = await tx
        .select({
          employmentId: leaveLedger.employmentId,
          leaveTypeId: leaveLedger.leaveTypeId,
          sum: sql<string>`coalesce(sum(${leaveLedger.days}), 0)`,
        })
        .from(leaveLedger)
        .where(
          and(
            inArray(leaveLedger.employmentId, ids),
            inArray(leaveLedger.leaveTypeId, earnedTypeIds),
            lt(leaveLedger.effectiveOn, cs),
          ),
        )
        .groupBy(leaveLedger.employmentId, leaveLedger.leaveTypeId);
      for (const r of prior) priorBalanceBy.set(`${cs}|${r.employmentId}|${r.leaveTypeId}`, Number(r.sum));
      // A boundary forfeit is an adjustment dated exactly at the cycle start; its presence means we've
      // already rolled this (emp, type) over (idempotency — also skips if a manual adjustment lands there).
      const adj = await tx
        .select({ employmentId: leaveLedger.employmentId, leaveTypeId: leaveLedger.leaveTypeId })
        .from(leaveLedger)
        .where(
          and(
            inArray(leaveLedger.employmentId, ids),
            inArray(leaveLedger.leaveTypeId, earnedTypeIds),
            eq(leaveLedger.entryType, 'adjustment'),
            eq(leaveLedger.effectiveOn, cs),
          ),
        );
      for (const r of adj) forfeited.add(`${cs}|${r.employmentId}|${r.leaveTypeId}`);
    }

    // ADR-0069: skip (employment, leave type) pairs with an ACTIVE frozen encashment snapshot.
    const frozenSet = await frozenSnapshotKeySet(tx, empIds, earnedTypeIds);

    let granted = 0;
    let forfeits = 0;
    const packBlocked: PackBlockedEmployment[] = [];
    // feedback cf9dcb98 — WHY EACH (employee, type) PAIR WAS PASSED OVER, tallied ON the engine's own
    // branches rather than re-derived after the fact. They are read only where the breakdown comes out
    // empty, and they are what separates "this configuration reaches nobody" from "every balance is
    // frozen for encashment" — two states the one flat sentence described identically.
    let skipNoEntitlement = 0;
    let skipFrozen = 0;
    let earnedToDateTotal = 0;
    // r301 — the breakdown, unrolled per pair. Pushed beside `group.count += 1` and nowhere else.
    const pairs: EarnedAccrualPair[] = [];
    const forfeitPairs: Pick<EarnedAccrualPair, 'employmentId' | 'leaveTypeId'>[] = [];
    for (const e of emps) {
      const pack = packFor(e.country);
      if (!pack) {
        packBlocked.push({ employmentId: e.employmentId, country: e.country ?? null, reason: 'country_pack_inactive' });
        continue;
      }
      for (const typeId of earnedTypeIds) {
        const type = types.find((t) => t.id === typeId);
        if (!type) continue;
        // bc36c768 — the NOT-CONFIGURED gate, FIRST, before any method resolution. `earnedTypeIds` above
        // already excludes such a type, so this is belt-and-braces; it is here anyway because the two
        // filters are reached by different call shapes and a scoped manual run must not be one refactor
        // away from crediting a type the reporter was told grants nothing.
        if (isAccrualUnconfigured(type)) continue;
        // 2D-2: the cycle start anchors both the entitlement band (service years measured at it) and the
        // accrual window. Calendar joiners still pro-rate from their join month; anniversary employees
        // accrue from their own cycle start (which, for a joiner, is their hire month).
        // Leave Year Type override (e1a51aea): the effective cycle is per (employee, type) — a type-level
        // 'a2a'/'c2c' override wins over the company cycle; null keeps the company cycle (byte-identical).
        const cyc = cycleFor(typeId, e.leaveCycle);
        const cycleStart = earnedCycleStart(e.hiredOn, p.asOf, cyc);
        const years = serviceYearsAt(e.hiredOn, cycleStart);
        const other = otherEarning.get(typeId);
        // 54667f1a — not this employee's kind of leave: nothing is given, as when a year is opened.
        if (other?.eligibility != null && !isProfileEligible(other.eligibility as LeaveEligibility, identityBy?.get(e.employmentId), 'exclude')) {
          skipNoEntitlement += 1;
          continue;
        }
        // 54667f1a — the day the days are worked out for. Nobody earns after the last day of service. 80f9d462: nor Annual Leave,
        // for a last day recorded since migration 11170. For one recorded before, Annual Leave still counts to the run's own day.
        const serviceEnd = leaveServiceEnd(e);
        const lastDay = other || e.endRecordedAt != null ? serviceEnd : null;
        const earnedUntil = lastDay !== null && lastDay < p.asOf ? lastDay : p.asOf;
        // This employee may resolve NO entitlement template even when the type is configured for somebody
        // else — accrue only when THEIR resolution yields an earned policy. A null carrier makes
        // `pol?.method` undefined and the gate below skips them, which is the same shape the grade-policy
        // resolution had and is why the guard needs no separate `noOpinion` branch here: `accrueEarnedLeave`
        // only ever grants a POSITIVE shortfall, so an unconfigured employee accrues nothing rather than
        // being clawed back.
        // Leave Entitlement Rules Engine: service measured at cycleStart (same as the 2D-2 comment above).
        // 9816a5ad step 2: the template band decides the DAYS, the leave type decides every RULE — so the
        // earning METHOD is untouched by the entitlement layer and the `isEarnedMethod` gate below decides
        // on exactly what it decided on before.
        const earnedBand = templates.gradeBandFor(e.employmentId, typeId, years);
        const composed = composeEntitlement({
          floorDays: pack.leave.entitlement(type.code, years),
          templateBand: earnedBand,
          rules: type,
        });
        const pol = composed.policy;
        if (!isEarnedMethod(pol?.method)) {
          skipNoEntitlement += 1; // cf9dcb98: no entitlement table resolved for THIS employee (r209's 2nd zero)
          continue;
        }
        if (frozenSet.has(`${e.employmentId}|${typeId}`)) {
          skipFrozen += 1; // cf9dcb98 — ADR-0069, and it is not the same silence as the line above
          continue;
        } // ADR-0069: balance frozen for encashment
        // Grouped preview accumulator (feedback 2c7c6385): this (employee, type) resolves an earned policy,
        // so it belongs to the Company×Grade×Type group. Count it here (regardless of `toGrant`) — the
        // "Employee Count" column is the eligible population, not only those with a non-zero top-up.
        const groupKey = `${e.companyId}|${e.gradeId ?? ''}|${typeId}`;
        let group = groupBy.get(groupKey);
        if (!group) {
          group = {
            companyId: e.companyId,
            companyName: e.companyName,
            gradeId: e.gradeId ?? null,
            leaveTypeId: typeId,
            method: pol!.method!,
            count: 0,
            entitlementGenerated: 0,
          };
          groupBy.set(groupKey, group);
        }
        group.count += 1;
        const pair: EarnedAccrualPair = { employmentId: e.employmentId, leaveTypeId: typeId, days: 0 };
        // 2D-3: cap what carries into the new cycle. Posted once per cycle, dated at the cycle start
        // (guarded by `forfeited`). Leave Year Type override (e1a51aea): the maps are keyed cs|emp|type —
        // this (emp, type)'s window.
        //
        // 7cd914b1: this used to be `type.code === 'ANNUAL' ? pol!.carryMax : 0`, the same Annual-only gate
        // openLeaveYear carried. It now asks resolveCarryAllowance, the SAME function openLeaveYear asks —
        // an earned type and a lump-sum type must not disagree about how much carries, and two hand-written
        // copies of `min(balance, cap)` are exactly how they would come to.
        const carryKey = `${cycleStart}|${e.employmentId}|${typeId}`;
        const priorBalance = (priorBalanceBy.get(carryKey) ?? 0) + (within?.priorDays ?? 0);
        // a32e894e Stage 2 — the carry into the cycle opening on `cycleStart`, from the employee's table once the type
        // is confirmed for that year (otherwise `pol` unchanged, byte-identical).
        // 7ee0135e revision 3 — the table in force on that day, which is another one before a leave benefit date.
        const openingBand = templates.bandFor(e.employmentId, typeId, years, cycleStart);
        const baseCarry = resolveCarryAllowance(carryPolicyInForceOnOpening(pol, earnedBand, openingBand, type, cycleStart), priorBalance);
        // Feedback 9d8cf621 — Maximum Balance Days also bounds the earned carry: nothing more than the cap
        // can be retained into the new cycle. null ⇒ pass-through.
        const retainedCarry =
          pol!.maxBalanceDays != null ? Math.min(baseCarry, Math.max(0, pol!.maxBalanceDays)) : baseCarry;
        // 54667f1a — what this leave year was given before the type started to earn. Nothing for Annual Leave.
        const rows = accrualRowsBy.get(`${e.employmentId}|${typeId}`) ?? [];
        const earlier = other
          ? daysGivenBeforeEarningOf({ type: other, rows, policy: pol!, annualDays: composed.days, cycleStart, hiredOn: e.hiredOn, leaveCycle: cyc, serviceEnd })
          : null;
        if (!forfeited.has(carryKey) && !earlier?.keepsEarlierDays && earnedUntil >= cycleStart) {
          const forfeit = Math.round((priorBalance - retainedCarry) * 100) / 100;
          if (forfeit > 0) {
            // dryRun (feedback 2c7c6385): compute the same forfeit but write NOTHING — preview == commit.
            if (!dryRun) {
              await tx.insert(leaveLedger).values({
                tenantId: ctx.tenantId,
                employmentId: e.employmentId,
                leaveTypeId: typeId,
                entryType: 'adjustment',
                days: (-forfeit).toFixed(2),
                effectiveOn: cycleStart,
                reason: CARRY_FORFEIT_REASON_CAP,
                generationRunId,
              });
            }
            forfeited.add(carryKey);
            forfeits += 1;
            if (prePass) forfeitPairs.push({ employmentId: e.employmentId, leaveTypeId: typeId });
            if (within) within.cut += forfeit;
          }
        }
        // Benefit Scheme (b83c6a3b): scheme band days supersede pol.days as the annual target. 6e9a126e:
        // a template supersedes both. Composed ONCE above, beside the policy resolution it belongs to —
        // identical to openLeaveYear / the hire grant / the recalc kernel. fa3f4ccb: the EA floor no longer
        // clamps here (or anywhere) — it is passed only so the shared helper can flag a below-minimum figure.
        const entitlement = composed.days;
        // 7ee0135e revision 3 — null for everyone without a counting leave benefit date, i.e. exactly the run as it was.
        const kept = templates.keptBandFor(e.employmentId, typeId, years);
        if (entitlement <= 0 && !((kept?.band?.days ?? 0) > 0)) continue;
        // r301 (parent hand-fix) — recorded only once the pair has an entitlement to earn: a 0-day pair used to be
        // listed first and so read "already up to date" (and Passed) on Generate Entitlement.
        pairs.push(pair);
        // bc36c768 — THE SHARED KERNEL. This used to be four lines of period arithmetic written out here
        // and again inside projectExpectedEntitlement. One function now, called from both, because the two
        // must agree to the day or every profile edit posts an oscillating delta (see earnedToDateFor).
        //
        // d58bfa3f — THE a2c FIRST YEAR IS NOT EARNED DAY BY DAY, AND THIS IS WHERE THAT WAS MISSING.
        //
        // `projectExpectedEntitlement` tests `isA2cFirstYear` BEFORE its earned branch and projects the
        // up-front part-year figure; this engine had no a2c handling at all and credited period slices. The
        // two therefore disagreed for the whole of an employee's hire year — which bc36c768 recorded as a
        // known gap ("closing it is a separate item") and test/leave-earning-method-simplified.test.ts
        // excluded BY ASSERTION rather than by silent omission. This is that item.
        //
        // The shape is REAL and the reporter's figures are its two sides: an ANNUAL a2c type, hire 23 Jul,
        // 16 days/year — the kernel says 162/365 × 16 = 7.10, this engine said 57/365 × 16 = 2.50, and the
        // employee's screen showed 2.50 because the hire grant writes NOTHING for an earned type (measured)
        // so the accrual sweep was the only writer.
        //
        // WHICH WAY IT WAS CLOSED, because the code named two options. Not "teach the period arithmetic
        // about a2c" — an a2c first year is not a partial year being earned, it is a part-year entitlement
        // granted UP FRONT, and slicing it would be inventing a third definition. Instead the engine calls
        // the SAME predicate and the SAME helper the kernel already uses, so there is one rule with two
        // callers, which is the invariant every other branch in this function is built on.
        //
        // Year two onward is untouched: `isA2cFirstYear` is false once the hire year ends, and an a2c type
        // is an ordinary calendar type from then on.
        const a2cType = earnedTypes.find((t) => t.id === typeId);
        // 2e1666ba: Yearly Accrual declines the a2c up-front first year (`a2cFirstYearGrantApplies`) — the same
        // predicate the projection kernel asks, so the engine and the kernel still agree to the day.
        const firstYearAtOnce = a2cFirstYearGrantApplies(a2cType?.yearCycleOverride, a2cType?.code ?? '', e.hiredOn, p.asOf, pol!.method);
        // 80f9d462 — Yearly Accrual on the last day of the year: the part of the year HR's ticks leave. Null for every other method.
        const share = leaveYearShare({ type, rules: type, method: pol!.method, employee: { ...e, companyCycle: e.leaveCycle }, yearStart: cycleStart });
        let earnedToDate = firstYearAtOnce
          ? a2cFirstYearEntitledToDate(e.hiredOn, p.asOf, entitlement, serviceEnd)
          : earnedToDateFor({
              method: pol!.method,
              accrualDay: pol!.accrualDay ?? null,
              annualDays: entitlement,
              cycleStart,
              hiredOn: e.hiredOn,
              leaveCycle: cyc,
              asOf: earnedUntil,
              // 2e1666ba rev 4 — Yearly Accrual on the last day shapes a joiner's first year as the hire grant does.
              typeCode: a2cType?.code ?? '',
              yearCycleOverride: a2cType?.yearCycleOverride ?? null,
              serviceEnd,
              share,
            });
        const beforeLimits = earnedToDate;
        // Feedback b81d3c52 — Rounding Method (the Accrual Process surface). The CUMULATIVE-to-date figure
        // is tidied every period, before the room-cap, so the running balance the Accrual Process credits
        // is itself a whole day: 'up' shows whole days as they build, 'down' floors a small early
        // cumulative to 0 (no row is written — see the `toGrant > 0` guard) and then builds. Because that
        // guard never posts a NEGATIVE top-up, switching to 'down' mid-cycle cannot claw back what is
        // already credited — only forward periods accrue less (the forward-only contract; the save-time
        // recalc kernel deliberately does not reproject on a rounding-only edit either).
        // a76bbe93 — unchanged: only earned methods reach this line, and their rule is the Earned to Date one
        // (`rounding_*`), which is what `creditRoundingFor` answers for them.
        // 7ee0135e revision 3 — with a leave benefit date, the split of the same raw figure over the two tables, rounded by
        // the same rule (`splitEntitlement`). The projection kernel asks the same function with the same inputs.
        earnedToDate = benefitDateSplit({
          kept,
          type,
          rules: type,
          policy: pol,
          floor: (code, y) => pack.leave.entitlement(code, y),
          years,
          untickedRaw: earnedToDate,
          currentDays: entitlement,
          overYear: true,
          cycleStart,
          hiredOn: e.hiredOn,
          leaveCycle: cyc,
          asOf: earnedUntil,
          yearCycleOverride: a2cType?.yearCycleOverride ?? null,
          serviceEnd,
          share,
        })?.days ?? applyRounding(earnedToDate, pol!.roundingMethod, pol!.roundingThreshold, pol!.roundingBands);
        // Feedback 9d8cf621 — Maximum Balance Days: cap the cumulative earned so retainedCarry + earned
        // never exceeds the cap (i.e. the running balance stays ≤ cap across the cycle). null ⇒ no cap.
        if (pol!.maxBalanceDays != null) {
          // 54667f1a: where the earlier days were not cut they are all still there; the ones counted below are part of the figure.
          const brought = earlier?.keepsEarlierDays && !forfeited.has(carryKey) ? Math.max(0, priorBalance - earlier.ahead) : retainedCarry;
          const room = Math.max(0, Math.round((Math.max(0, pol!.maxBalanceDays) - brought) * 100) / 100);
          earnedToDate = Math.min(earnedToDate, room);
        }
        // feedback cf9dcb98 — reason (c), and it is accumulated HERE because this is the only line that
        // knows the figure. `toGrant` below is `earnedToDate - already`: a preview whose every group reads
        // 0.00 means either "nothing has been earned yet at this date" or "everything earned is already on
        // the ledger", and the two want opposite actions from HR. Σ earnedToDate is what tells them apart.
        earnedToDateTotal = Math.round((earnedToDateTotal + earnedToDate) * 100) / 100;
        if (dryRun) pair.earnedToDate = earnedToDate;
        // c8052ae3 — the SAME closed interval the profile recalc uses. This sum had a start and no end,
        // so a grant already written for the NEXT leave year counted as this cycle's accrual and the
        // monthly top-up went quiet for the rest of the year. `leaveCycleEnd` is the one definition of
        // where a cycle stops, shared with `projectExpectedEntitlement`, so the engine that CREDITS and
        // the kernel that PROJECTS cannot disagree about which rows belong to the window.
        const cycleEnd = leaveCycleEnd(cycleStart);
        if (prePass) pair.cycleEnd = cycleEnd;
        const inCycle = rows.reduce(
          (s, r) => (r.effectiveOn >= cycleStart && r.effectiveOn <= cycleEnd ? s + r.days : s),
          0,
        );
        // 54667f1a — with the days given up front for the months of this leave year up to 31 December. While they cover all of
        // those months nothing is added on top of them, whatever the rounding makes of the figure.
        const already = !earlier ? inCycle
          : earlier.coveredUntil !== null && earnedUntil <= earlier.coveredUntil ? Math.max(earnedToDate, inCycle + earlier.ahead)
            : inCycle + earlier.ahead;
        const toGrant = Math.round((earnedToDate - already) * 100) / 100;
        if (dryRun) {
          const byPeriod = !firstYearAtOnce && (pol!.method === 'earned_monthly' || pol!.method === 'earned_quarterly')
            ? earnedPeriodWorking({ method: pol!.method, accrualDay: pol!.accrualDay ?? null, cycleStart, hiredOn: e.hiredOn, leaveCycle: cyc, asOf: earnedUntil })
            : null;
          pair.already = Math.round(already * 100) / 100;
          pair.working = {
            method: pol!.method!,
            firstYearAtOnce,
            annualDays: entitlement,
            totalPeriods: byPeriod?.totalPeriods ?? null,
            periods: byPeriod?.periods ?? null,
            beforeLimits,
          };
        }
        if (toGrant > 0) {
          // dryRun (feedback 2c7c6385): compute the same top-up but write NOTHING — preview == commit.
          if (!dryRun) {
            await tx.insert(leaveLedger).values({
              tenantId: ctx.tenantId,
              employmentId: e.employmentId,
              leaveTypeId: typeId,
              entryType: 'accrual',
              days: toGrant.toFixed(2),
              effectiveOn: earnedUntil,
              generationRunId,
            });
          }
          granted += 1;
          group.entitlementGenerated = Math.round((group.entitlementGenerated + toGrant) * 100) / 100;
          pair.days = toGrant;
        }
      }
    }
    // Materialise the grouped breakdown for the preview/summary table (feedback 2c7c6385).
    const breakdown: EarnedAccrualGroup[] = [...groupBy.values()]
      .map((g) => {
        const type = types.find((t) => t.id === g.leaveTypeId)!;
        return {
          companyId: g.companyId,
          companyName: g.companyName,
          gradeId: g.gradeId,
          gradeName: g.gradeId ? (gradeNameById.get(g.gradeId) ?? null) : null,
          leaveTypeId: g.leaveTypeId,
          leaveTypeCode: type.code,
          leaveTypeName: type.name,
          employeeCount: g.count,
          accrualPeriod,
          method: g.method,
          entitlementGenerated: g.entitlementGenerated,
        };
      })
      .sort(
        (a, b) =>
          a.companyName.localeCompare(b.companyName) ||
          (a.gradeName ?? '').localeCompare(b.gradeName ?? '') ||
          a.leaveTypeName.localeCompare(b.leaveTypeName),
      );

    // dryRun (feedback 2c7c6385): a PREVIEW must leave no trace — skip the audit event entirely. A real
    // run appends ONE summary event; the ledger rows are the per-item audit (deliberate skip, as openLeaveYear).
    if (!dryRun) {
      // feedback 2c7c6385 (product decision 4): stamp the scope so a manual scoped run is distinguishable
      // from the unscoped monthly cron in the audit log. Empty arrays ⇒ "all" on that axis. IDs only (no
      // PII — see test/event-payload-pii-guard.test.ts). A batch of a background run hands the payload
      // over; the run appends one event carrying the run's own scope.
      const payload = {
        asOf: p.asOf,
        granted,
        forfeits,
        companyIds: scopeCompanyIds,
        gradeIds: scopeGradeIds,
        leaveTypeIds: scopeTypeIds,
        // r301 — so a run Generate Entitlement triggered for named employees does not read, in the audit
        // log, as an unscoped sweep of everyone. `[]` ⇒ unscoped, as on the axes above (an EMPTY employee
        // scope never reaches this line: it has no employments and returns at exit 3).
        employmentIds: scopeEmpIds ?? [],
      };
      if (run) run.onSummary(payload);
      else await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-year',
        aggregateId: ctx.tenantId,
        eventType: 'leave.earned-accrual.run',
        actor: actorOf(ctx),
        payload,
      });
    }
    // feedback cf9dcb98 — EXIT 4, the last one: the configuration is present, the population is present,
    // and not one (employee, type) pair reached an earned entitlement. Three different states arrive here
    // and the old sentence described all three identically; the counters above, tallied on the engine's own
    // branches, are what separates them.
    let emptyReason: EarnedAccrualEmptyReason | null = null;
    let archivedHint: ArchivedLeaveTypeHint[] = [];
    if (breakdown.length === 0) {
      const earnedTypeRows = types.filter((t) => earnedTypeIds.includes(t.id));
      const earnedTypeNames = earnedTypeRows.map((t) => t.name).sort((a, b) => a.localeCompare(b));
      if (packBlocked.length === emps.length) {
        // Every employment sits in a country with no active pack — nothing was even attempted.
        emptyReason = {
          kind: 'country_pack_inactive',
          countries: [...new Set(packBlocked.map((b) => b.country).filter((c): c is string => !!c))].sort(),
        };
      } else if (skipFrozen > 0 && skipNoEntitlement === 0) {
        // ADR-0069: the balances are deliberately held for encashment. Not a configuration fault at all.
        emptyReason = { kind: 'balance_frozen', leaveTypeNames: earnedTypeNames };
      } else {
        // r209's SECOND ZERO, and the one worth a sentence: the type HAS entitlement tables (it had to, to
        // reach `earnedTypeIds`) and no eligibility rule points any of these employees at one. A
        // half-built configuration, which reads on screen exactly like an empty one until it is named.
        //
        // `hasTemplatesFor` is r209's free reader over the SAME `activeTemplatesAt` map the resolution was
        // built from; it is asked rather than assumed so that if the two datings ever diverge, this names
        // the types the resolver actually saw tables for, not the ones an earlier filter believed in.
        const withTables = earnedTypeRows.filter((t) => templates.hasTemplatesFor(t.id)).map((t) => t.name);
        emptyReason = {
          kind: 'no_eligibility_match',
          leaveTypeNames: (withTables.length ? withTables : earnedTypeNames).sort((a, b) => a.localeCompare(b)),
        };
      }
      archivedHint = await archivedHintFor(scopedTypeNames);
    }
    const asked = prePass ? { forfeitPairs } : {};
    return { granted, forfeits, breakdown, packBlocked, emptyReason, archivedHint, earnedToDateTotal, pairs, ...asked };
  }, snapshot);
}

/** 54667f1a — who an employee is, as `isProfileEligible` reads it: one statement for the whole run, made only when a type of the
 *  run that is not Annual Leave says who it is for. */
async function readIdentityFactsTx(tx: Tx, employmentIds: readonly string[]) {
  const rows = await tx
    .select({
      employmentId: employment.id,
      gender: person.gender,
      marital: person.maritalStatus,
      orgDivision: employment.orgDivision,
      orgBranch: employment.orgBranch,
      orgRegion: employment.orgRegion,
      orgLine: employment.orgLine,
      orgSection: employment.orgSection,
      orgTeam: employment.orgTeam,
      orgBase: employment.orgBase,
      employmentCategory: employment.employmentCategory,
    })
    .from(employment)
    .innerJoin(person, eq(person.id, employment.personId))
    .where(inArray(employment.id, [...employmentIds]));
  return new Map(rows.map((r) => [r.employmentId, r] as const));
}
/** 54667f1a — `daysGivenBeforeEarning` (lib/leave-earning.ts) for one employee's leave year, with the method's own arithmetic. The
 *  credit run and the recalculation both ask it, so they count the same days as already given. Year-end accrual has given
 *  nothing by 31 December of a leave year that ends later; its months are counted as monthly accrual counts them. */
function daysGivenBeforeEarningOf(p: {
  type: LeaveEarningRow;
  rows: readonly GivenDays[];
  policy: ResolvedPolicy;
  annualDays: number;
  cycleStart: string;
  hiredOn: string;
  leaveCycle: string | null | undefined;
  serviceEnd: string | null;
}) {
  const { earningChangedAt } = p.type;
  const yearly = p.policy.method === YEARLY_END_ACCRUAL_METHOD || p.policy.method === YEARLY_ACCRUAL_METHOD;
  return daysGivenBeforeEarning({
    changedAt: earningChangedAt,
    changedOn: earningChangedAt ? todayInKualaLumpur(earningChangedAt) : null,
    cycleStart: p.cycleStart,
    given: p.rows,
    wholeYear: p.annualDays,
    earnedByYearEnd: (asOf) => {
      const input: EarnedToDateInput = {
        method: yearly ? 'earned_monthly' : p.policy.method, accrualDay: yearly ? null : p.policy.accrualDay, annualDays: p.annualDays,
        cycleStart: p.cycleStart, hiredOn: p.hiredOn, leaveCycle: p.leaveCycle, asOf, serviceEnd: p.serviceEnd,
      };
      return earnedToDateFor(input);
    },
  });
}

/** Earned accrual's scoped active leave types, with the type's own rules (the one shared shape): read by the
 * engine, or once per run by `readEarnedAccrualRunInputsTx`. */
function readEarnedAccrualActiveTypesTx(tx: Tx, scopeTypeIds: readonly string[]) {
  return tx
    // Leave Year Type override (e1a51aea): yearCycleOverride is selected so the per-type effective cycle
    // can be resolved below (resolveLeaveYearCycle) — null on every pre-existing row ⇒ company cycle.
    // 9816a5ad step 2: the type's own rules ride along (see leaveTypeRuleColumns).
    // 54667f1a: with what `creditRunCovers` asks, and who the type is for.
    .select({ id: leaveType.id, name: leaveType.name, eligibility: leaveType.eligibility, ...leaveEarningColumns, ...leaveTypeRuleColumns })
    .from(leaveType)
    .where(
      and(
        isNull(leaveType.archivedAt),
        // Leave-Type scope filter (feedback 2c7c6385). Empty ⇒ every active type, narrowed below.
        scopeTypeIds.length ? inArray(leaveType.id, [...scopeTypeIds]) : undefined,
      ),
    );
}

// ── Entitlement-correction recalculation (feedback 49809272) ───────────────────────────────────────

/**
 * Pure per-employee current-cycle entitlement projection — the shared kernel used by BOTH recalc paths:
 * the configuration-triggered `reprojectEntitlementForLeaveType` (49809272) and the profile-triggered
 * `reprojectEntitlementForEmployment` (R45 7527ea5f). Given the employee's service facts + their winning
 * entitlement-template band for one leave type, it returns the entitlement that SHOULD be materialized to
 * `asOf` for the current cycle, plus that cycle's window start. Byte-identical to the granting engines
 * (openLeaveYear / the hire grant / accrueEarnedLeave): resolve the band, apply the leave type's rules,
 * then project upfront (calendar-year, hire-month prorate for ANNUAL) or earned (elapsed periods only).
 *
 * Returns null to signal a defensive SKIP — three different reasons, all meaning "leave this employee and
 * type completely alone": the type is not configured (bc36c768), NOTHING resolves for this employee
 * (`noOpinion`, the 6e9a126e guard), or an anniversary company's calendar-year re-resolution flips the
 * winner to an earned method (mixing windows).
 *
 * ⚠️ c8052ae3 — IT RETURNS THE CYCLE AS A CLOSED INTERVAL, `windowStart` AND `windowEnd`, AND `windowEnd`
 * IS NOT OPTIONAL GARNISH. Callers subtract "already granted inside the window" from `expected`. Before
 * `windowEnd` existed they had only a start, so a grant already written ahead for the NEXT leave year fell
 * inside every caller's filter and was counted as this cycle's — and the difference came back as a large
 * negative clawback on an ordinary profile save (production: 180.00 read against 60.00, −120.00 posted).
 * A caller that uses `windowStart` without `windowEnd` is reintroducing that defect. See `leaveCycleEnd`.
 */
export function projectExpectedEntitlement(
  // Leave Year Type override (e1a51aea): `leaveCycle` is the EFFECTIVE cycle for the (type, company) pair —
  // callers resolve it via resolveLeaveYearCycle(type.yearCycleOverride, company.leaveCycle) before calling.
  // `terminatedOn` (adcdf215): a first-year a2c LEAVER's last day of service — passed as the serviceEnd cap
  // into the up-front kernel so the figure prorates to their exit, not the full year. Absent/null ⇒ active
  // employee ⇒ full up-front figure. Ignored on every non-a2c branch (byte-identical for other callers).
  emp: {
    hiredOn: string;
    leaveCycle: string | null;
    gradeId: string | null;
    companyId: string;
    terminatedOn?: string | null;
    /** 54667f1a — the last day the leave type earns for, when that is before `asOf`: the last day of service, as the credit run
     *  counts it. The leave year is still the one that holds `asOf`. Absent ⇒ earned up to `asOf`. */
    earnsUntil?: string | null;
    /** 80f9d462 — what `leaveYearShare` asks beside the hire date: the company's own cycle, the last day of the employment, and
     *  when it was recorded. Absent ⇒ no last day recorded since migration 11170. */
    companyCycle?: string | null;
    employmentEnd?: string | null;
    endRecordedAt?: Date | string | null;
  },
  typeCode: string,
  floor: (code: string, years: number) => number,
  asOf: string,
  /** Anniversary to Calendar (f3a64d90): the RAW `leave_type.year_cycle_override` string — NOT the resolved
   *  cycle above (a2c resolves to 'calendar', which is deliberately indistinguishable from c2c). Only 'a2c'
   *  is load-bearing here, and only for ANNUAL in the employee's hire year. Absent ⇒ byte-identical
   *  pre-existing behaviour for every other caller. */
  yearCycleOverride?: string | null,
  /** Feedback 9816a5ad step 2 — the leave TYPE's own rule columns. The template band supplies the DAYS;
   *  every rule (earning method / carry forward / rounding / maximum balance) comes from here. Absent
   *  (undefined) ⇒ no rules at all (see `applyLeaveTypeRules`).
   *
   *  This kernel is the reason the parameter exists rather than the callers overlaying afterwards: it
   *  re-resolves the entitlement internally (the anniversary/upfront branch below), so an overlay applied
   *  by the caller could only ever cover the FIRST resolution and the second would silently lose the
   *  type's rules. */
  typeRules?: LeaveTypeRules | null,
  /** 6e9a126e — the employee's winning ENTITLEMENT TEMPLATE band at a given service length
   *  (`buildTemplateEntitlementResolver(...).bandFor`, partially applied by the caller). null = nothing
   *  resolves for this employee, which is `noOpinion` and a SKIP. Absent (undefined) ⇒ the same, which is
   *  what the pure unit tests of the non-entitlement branches of this kernel rely on.
   *
   *  A FUNCTION OF `years`, not a resolved band, for exactly the reason `typeRules` is a parameter rather
   *  than a caller-side overlay: this kernel RE-RESOLVES internally (the anniversary/upfront branch below),
   *  and a band resolved once by the caller would pin the first resolution while the second silently used
   *  the wrong service length. */
  templateBandForYears?: (years: number) => ServiceBand | null,
  /** 7ee0135e revision 3 — the kept table at a given service length (`TemplateEntitlementResolver.keptBandFor`, partially
   *  applied), and the type's role, which with its code says which leave the split and the legal minimum are for. A
   *  FUNCTION OF `years` for the reason above. Absent, or answering null ⇒ no benefit date counts, and the figure is the one
   *  this kernel has always given. */
  benefitDate?: { keptBandForYears: (years: number) => KeptTableBand | null; role: string | null },
): { expected: number; windowStart: string; windowEnd: string; annualDays: number; split?: EntitlementSplit } | null {
  // bc36c768 — THE NOT-CONFIGURED GATE, first, before any method resolution.
  //
  // ⚠️ IT MUST RETURN null (SKIP THE TYPE), NOT 0. All three callers treat null as "leave this
  // employee/type completely alone" (`if (!projected) continue`), so no ledger row is written and the
  // delta is exactly 0.00. Returning 0 would instead make each caller compute `0 − alreadyPosted` and post
  // a NEGATIVE compensating adjustment clawing back every day already credited — the precise inversion of
  // the risk this gate exists to remove, on a reset the reporter was promised moves no balance.
  if (isAccrualUnconfigured(typeRules)) return null;
  const yearStart = `${asOf.slice(0, 4)}-01-01`;
  const cycleStartEarned = earnedCycleStart(emp.hiredOn, asOf, emp.leaveCycle);
  let years = serviceYearsAt(emp.hiredOn, cycleStartEarned);
  // ⚠️ THE ENTITLEMENT IS RESOLVED TWICE AND COMPOSED ONCE. The anniversary branch below re-anchors the
  // band to the calendar year-open, and the earned/upfront probe has to ask the SECOND resolution's rules,
  // not the first's — so `resolveEntitlement` is a function of `years` rather than a value. The DAYS are
  // then composed exactly once, at the final years, by the single shared `composeEntitlement`.
  const resolveEntitlement = (y: number) => {
    const templateBand = templateBandForYears?.(y) ?? null;
    return { templateBand, pol: applyLeaveTypeRules(policyFromTemplateBand(templateBand), typeRules) };
  };
  let resolved = resolveEntitlement(years);
  const earnedMethod = isEarnedMethod(resolved.pol?.method);
  if (!earnedMethod && cycleStartEarned !== yearStart) {
    // Anniversary company whose winner is upfront: re-resolve with service measured at the calendar
    // year-open (openLeaveYear's own band anchor). If a banded config flips the winner to an earned
    // method under these years, skip defensively rather than mix windows.
    years = serviceYearsAt(emp.hiredOn, yearStart);
    resolved = resolveEntitlement(years);
    if (isEarnedMethod(resolved.pol?.method)) return null;
  }
  // Anniversary to Calendar (f3a64d90): the first-year window is the CALENDAR year, whatever the resolved
  // policy method says — a2c resolves to 'calendar' so cycleStartEarned already equals yearStart, but
  // stating it here keeps the invariant explicit rather than incidental.
  // 2e1666ba: Yearly Accrual declines the a2c up-front first year — the same predicate accrueEarnedLeave asks.
  const a2cFirstYear = a2cFirstYearGrantApplies(yearCycleOverride, typeCode, emp.hiredOn, asOf, resolved.pol?.method);
  const windowStart = !a2cFirstYear && earnedMethod ? cycleStartEarned : yearStart;

  // ⚠️ ONE-COMPOSITION INVARIANT — identical to openLeaveYear / the hire grant / accrueEarnedLeave: the
  // resolved entitlement comes from the one shared composition (`composeEntitlement`), at the FINAL years
  // (post-re-resolution above), matching the sweeps' own band anchor.
  // fa3f4ccb: the statutory floor no longer clamps, so a correction can now claw back BELOW the EA minimum
  // when that is what the configuration says — which is the requested behaviour, not a defect. `floor` is
  // still resolved and still passed, purely to feed the below-minimum flag.

  // 6e9a126e — THE "NO OPINION" GUARD. NOTHING CONFIGURED IS NOT ZERO DAYS.
  //
  // ⚠️ SAME CONTRACT AS THE bc36c768 GATE ABOVE: return null (SKIP), never 0. All three callers read null
  // as "leave this employee/type completely alone" (`if (!projected) continue`), so no ledger row is
  // written and the delta is exactly 0.00. Returning 0 would make each caller compute `0 − alreadyPosted`
  // and post a NEGATIVE compensating adjustment clawing back days already credited — driving live
  // balances toward zero on an ordinary profile save.
  //
  // THIS SHIPS IN THE RELEASE THAT CLEARS NOTHING, ON PURPOSE. Release three empties the entitlement
  // configuration the reporter asked to reset; from that moment every unconfigured employee/type pair
  // takes this branch. A safety property that lands in the same change as the hazard it guards has never
  // once been observed working without it.
  //
  // The predicate is on the RESOLUTION, not the composed number: no band at all and a band saying 0 days
  // (somebody typed zero) are different facts that `days ?? 0` flattens into the same 0. See
  // `noEntitlementOpinion` for the full argument.
  //
  // RELEASE THREE MADE THIS THE ONLY THING STANDING BETWEEN AN EMPTY CONFIGURATION AND A CLAWBACK. Both
  // old layers are gone and both new tables are empty until the reporter retypes, so from the moment this
  // ships EVERY employee/type pair takes this branch — and takes it on an ordinary profile save.
  //
  // ONE composition, at the FINAL years — the same `composeEntitlement` openLeaveYear, the hire grant and
  // accrueEarnedLeave call. `pol` below is its carrier, identical by construction to the probe's above.
  const composed = composeEntitlement({
    floorDays: floor(typeCode, years),
    templateBand: resolved.templateBand,
    rules: typeRules,
  });
  if (composed.noOpinion) return null;

  const pol = composed.policy;
  const days = composed.days;
  const earnedUntil = earnedMethod && emp.earnsUntil != null && emp.earnsUntil < asOf ? emp.earnsUntil : asOf;
  // 80f9d462 — the part of the year HR's ticks leave to a joiner of it and to somebody who leaves; null: as before, below.
  const share = leaveYearShare({
    type: { code: typeCode, yearCycleOverride },
    rules: typeRules,
    method: pol?.method,
    employee: { hiredOn: emp.hiredOn, companyCycle: emp.companyCycle ?? null, employmentEnd: emp.employmentEnd ?? null, endRecordedAt: emp.endRecordedAt ?? null },
    yearStart: windowStart,
  });
  let expected: number;
  if (share && !earnedMethod) {
    expected = leaveYearShareDays(share, days);
  } else if (a2cFirstYear) {
    // ⚠️ bc36c768 — THE a2c DIVERGENCE IS SCOPED HERE, NOT FIXED, AND THIS ITEM DOES NOT CLOSE IT. This
    // branch is tested BEFORE the earned branch below, while accrueEarnedLeave contains zero a2c handling
    // at all. So for an ANNUAL type with yearCycleOverride 'a2c' in an employee's HIRE year, the accrual
    // engine credits period slices while this kernel projects the up-front a2c figure — and those two
    // disagree TODAY, for earned_monthly, before any of this. earned_daily inherits that divergence
    // unchanged; extracting `earnedToDateFor` does NOT close it, because the two sides never reach the
    // shared function on the same input. The engine/kernel cross-check test excludes this combination BY
    // ASSERTION rather than by silent omission. Closing it — teaching accrueEarnedLeave about a2c, or
    // deciding that an a2c first year simply overrides any earned method — is a separate item.
    // Anniversary to Calendar (f3a64d90 → adcdf215), FIRST (hire) year only: the entitlement is the full
    // prorated part-year (join → 31 Dec) UP FRONT at (resolved entitlement ÷ 365) — the ONE shared kernel,
    // so the hire grant, this projection and the a2c correction can never disagree. A first-year LEAVER is
    // capped at their last day of service via `terminatedOn` (serviceEnd) so the figure never over-grants
    // days they never served. The window is the CALENDAR year (a2c resolves to 'calendar'), so carry/forfeit
    // anchoring and the year-two grant stay untouched. Every other a2c case — a non-ANNUAL type, or ANNUAL
    // in year two onward — falls through to the branches below and behaves like an ordinary calendar type.
    expected = a2cFirstYearEntitledToDate(emp.hiredOn, asOf, days, emp.terminatedOn ?? null);
  } else if (earnedMethod) {
    // bc36c768 — THE SHARED KERNEL, the same call the accrual engine makes. This was the second of the
    // two independent copies of the period arithmetic; the copy is gone and cannot come back by halves.
    expected = earnedToDateFor({
      method: pol!.method,
      accrualDay: pol!.accrualDay ?? null,
      annualDays: days,
      cycleStart: windowStart,
      hiredOn: emp.hiredOn,
      leaveCycle: emp.leaveCycle,
      asOf: earnedUntil,
      // 2e1666ba rev 4 — the same first-year shaping inputs the accrual engine passes.
      typeCode,
      yearCycleOverride: yearCycleOverride ?? null,
      serviceEnd: emp.terminatedOn ?? null,
      share,
    });
  } else if (emp.hiredOn >= windowStart && typeCode === 'ANNUAL') {
    // Joiner during the current leave year: ANNUAL pro-rates by hire month (core/org.ts formula).
    const month = Number(emp.hiredOn.slice(5, 7));
    expected = round2((days * (12 - (month - 1))) / 12);
  } else {
    // Existing employee (year-open grant) or a non-prorating type: the full resolved amount.
    expected = days;
  }
  // Feedback b81d3c52 mirrored into the kernel — round the projection at the SAME point and in the SAME
  // order (rounding, THEN the max-balance clamp) the three granting engines do, on EVERY branch (earned,
  // joiner pro-ration, full grant). REQUIRED for ledger agreement: without it, any reproject triggered by
  // an unrelated days/method change would compare a raw projection against a rounded ledger and post a
  // permanent oscillating delta. `pol` null (floor-only / scheme-only) ⇒ no method ⇒ pass-through.
  // a76bbe93 — the rule is the one the engine that CREDITED this figure used: the Earned to Date rule
  // (`rounding_*`) for an earned method, the Entitlement rounding for leave given up front
  // (`creditRoundingFor`), so the kernel and the three granting engines still agree to the day.
  const projectedRounding = creditRoundingFor(pol);
  // 7ee0135e revision 3 — with a leave benefit date the raw figure is split over the two tables and rounded once, by the
  // same function the year opening and the accrual run ask with the same inputs, so the ledger and this projection agree.
  const split = benefitDateSplit({
    kept: benefitDate?.keptBandForYears(years) ?? null,
    type: { role: benefitDate?.role, code: typeCode },
    rules: typeRules,
    policy: pol,
    floor,
    years,
    untickedRaw: expected,
    currentDays: days,
    // 54667f1a: a type only comes here with an earned method when that method is in use (`readEntitlementPlanTx`).
    overYear: earnedMethod || isEarnedAccrualType({ role: benefitDate?.role, code: typeCode }),
    cycleStart: windowStart,
    hiredOn: emp.hiredOn,
    leaveCycle: emp.leaveCycle,
    asOf: earnedUntil,
    yearCycleOverride: yearCycleOverride ?? null,
    serviceEnd: emp.terminatedOn ?? null,
    share,
  });
  expected = split?.days ?? applyRounding(expected, projectedRounding.method, projectedRounding.threshold, projectedRounding.bands);
  // Feedback 9d8cf621 mirrored into the kernel (ae5b84d5): the winning band's Maximum Balance cap bounds
  // what the granting engines will ever materialize this cycle (applyMaxBalance at year-open/hire; the
  // earned room-cap in accrueEarnedLeave), so the projection must not exceed it either — on BOTH the
  // upfront and earned paths. Documented approximation: a carried-in prior-year balance is not re-derived
  // here — the year-open already capped carry+grant, and this clamp guarantees the in-cycle granted total
  // never exceeds the cap. No cap (null/undefined) ⇒ pass-through.
  if (pol?.maxBalanceDays != null) {
    expected = Math.min(expected, round2(Math.max(0, pol.maxBalanceDays)));
  }
  // c8052ae3: the cycle is a CLOSED interval now — [windowStart, windowEnd] — and both ends travel
  // together so no caller can accidentally use one without the other.
  // `annualDays` (52307561): the table's own yearly figure, which the Benefit Effective card names.
  return { expected, windowStart, windowEnd: leaveCycleEnd(windowStart), annualDays: days, ...(split ? { split } : {}) };
}

/** Anniversary to Calendar (f3a64d90 → adcdf215): the SYSTEM-generated adjustment reasons the a2c first-year
 *  model SUPERSEDES. Under a2c a first-year employee's entitlement is exactly the up-front part-year figure —
 *  there is no prior cycle to carry from (so no cap/expiry forfeit belongs in the window), and any earlier
 *  policy-/profile-recalc adjustment was computed under the model a2c replaces. A human festive-grant or
 *  a manual HR adjustment carries NO `sys:` reason and is therefore never touched. */
const a2cSupersededReasonCond = () =>
  or(
    recalcAdjustmentReasonCond(),
    like(leaveLedger.reason, `${A2C_RECALC_REASON_PREFIX}:%`),
    inArray(leaveLedger.reason, [
      CARRY_FORFEIT_REASON_CAP,
      CARRY_FORFEIT_REASON_EXPIRY,
      AGED_FORFEIT_REASON,
    ]),
  );

/** What an employee's a2c first year has been given in the calendar window [1 January, asOf]: the accrual-class rows (what
 *  YTD Entitled shows) and the superseded system adjustments (what Balance must be freed of), in one round-trip. */
type A2cWindowSums = { accrued: number; superseded: number };
async function a2cWindowSumsTx(tx: Tx, employmentIds: string[], leaveTypeId: string, asOf: string): Promise<Map<string, A2cWindowSums>> {
  const ledgerRows = await tx
    .select({
      employmentId: leaveLedger.employmentId,
      entryType: leaveLedger.entryType,
      days: leaveLedger.days,
    })
    .from(leaveLedger)
    .where(
      and(
        inArray(leaveLedger.employmentId, employmentIds),
        eq(leaveLedger.leaveTypeId, leaveTypeId),
        gte(leaveLedger.effectiveOn, `${asOf.slice(0, 4)}-01-01`),
        lte(leaveLedger.effectiveOn, asOf),
        or(
          inArray(leaveLedger.entryType, ['accrual', 'in_lieu_accrual']),
          and(eq(leaveLedger.entryType, 'adjustment'), a2cSupersededReasonCond()),
        ),
      ),
    );
  const sums = new Map<string, A2cWindowSums>();
  for (const r of ledgerRows) {
    const sum = sums.get(r.employmentId) ?? { accrued: 0, superseded: 0 };
    if (r.entryType === 'adjustment') sum.superseded = round2(sum.superseded + Number(r.days));
    else sum.accrued = round2(sum.accrued + Number(r.days));
    sums.set(r.employmentId, sum);
  }
  return sums;
}
/** The two rows the a2c first-year correction posts: see the header below. */
function a2cCorrectionOf(expected: number, sums: A2cWindowSums | undefined): { accrued: number; accrualDelta: number; reversal: number } {
  const accrued = sums?.accrued ?? 0;
  return { accrued, accrualDelta: round2(expected - accrued), reversal: round2(-(sums?.superseded ?? 0)) };
}

/** Where the background A2C job collects each corrected employee's history row and event (see `sink` below). */
export type A2cRecalcSink = {
  corrected(audit: typeof leaveEntitlementRecalcAudit.$inferInsert, event: Parameters<typeof appendEvent>[1]): void;
};
/** The employments an A2C re-projection of this type reaches, read the way `reprojectA2cEntitlement` reads them
 * (same window, same first-year predicate), with no lock: the background job's batches, each of which the engine
 * then re-reads and re-filters under its locks. `isA2c` false: the type is not on a2c, so the engine is a no-op. */
export async function a2cReprojectionCandidatesTx(tx: Tx, p: { leaveTypeId: string; asOf: string; yearCycleOverrideAs?: string | null }): Promise<{ isA2c: boolean; employmentIds: string[] }> {
  const [stored] = await tx.select({ code: leaveType.code, yearCycleOverride: leaveType.yearCycleOverride }).from(leaveType)
    .where(and(eq(leaveType.id, p.leaveTypeId), isNull(leaveType.archivedAt))).limit(1);
  const type = stored && p.yearCycleOverrideAs !== undefined ? { ...stored, yearCycleOverride: p.yearCycleOverrideAs } : stored;
  if (!type || type.yearCycleOverride !== A2C_OVERRIDE) return { isA2c: false, employmentIds: [] };
  const yearStart = `${p.asOf.slice(0, 4)}-01-01`;
  const rows = await tx.select({ employmentId: employment.id, hiredOn: employment.hiredOn }).from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(and(lte(employment.hiredOn, p.asOf), or(isNull(employment.terminatedOn), gte(employment.terminatedOn, yearStart))))
    .orderBy(employment.id);
  return { isA2c: true, employmentIds: rows.filter((e) => isA2cFirstYear(type.yearCycleOverride, type.code, e.hiredOn, p.asOf)).map((e) => e.employmentId) };
}

/**
 * Anniversary to Calendar — the dedicated first-year correction (feedback f3a64d90).
 *
 * WHY ITS OWN PATH, and not one more `adjustment` in the two existing recalc kernels: the "YTD Entitled"
 * figure on every leave summary is `accrued`, and `accrued` sums ONLY entryType in ('accrual',
 * 'in_lieu_accrual') (core/read.ts leaveBalances). An `adjustment` moves Balance and Available but is
 * INVISIBLE to YTD Entitled — so a plain adjustment could never lift a to-date figure to the up-front
 * target. This path therefore posts an ACCRUAL-CLASS row for the entitlement delta, which is what makes all
 * four surfaces (YTD Entitled, Available, Balance, and the Entitlement breakdown's cycleAccrual) move
 * together. adcdf215: this same accrual delta is what TOPS UP an already-in-flight build-up employee
 * (to-date → up-front, e.g. 10.90 → 19.73) on the next correction sweep — up-front ≥ to-date for a mid-year
 * first-year employee, so that top-up is never a claw-down.
 *
 * r389 (62a1bec1) — "YTD Entitled" (now Earned to Date) also counts the policy/profile recalc ADJUSTMENTS
 * (`isEarnedToDateRow`), but never the ones THIS function supersedes: the read model asks
 * `a2cSupersessionOf` and leaves a superseded recalc row beside this function's reversal, where the two net
 * out. Nothing here changed; the note is so nobody reads the paragraph above as still the whole rule.
 *
 * Two rows, both stamped `sys:a2c_recalc:<leaveTypeId>`:
 *  1. ACCRUAL delta — brings the window's accrual-class total to exactly the a2c target
 *     (a2cFirstYearEntitledToDate over the FULLY resolved entitlement: EA-1955 floor ∨ benefit-scheme band
 *     ∨ policy days). For a first-year LEAVER the target is capped at their last day of service (the
 *     candidate's `terminatedOn`, threaded through as the kernel's serviceEnd) so the correction never
 *     over-grants encashment / final pay. Signed: an employee whose ledger EXCEEDS the target is clawed
 *     DOWN, which the grant-only engines can never do.
 *  2. ADJUSTMENT reversal — cancels the superseded system rows in the window (see
 *     a2cSupersededReasonCond). Without it a pure accrual top-up would fix YTD Entitled and leave Balance
 *     wrong, which is precisely the defect reported (accrued 7.00, taken 3.50, balance −6.00: about −9.50
 *     of stale system rows). After both rows the ledger nets to target − debits, so
 *     Available = Balance = YTD Entitled − Taken − Pending.
 *
 * IDEMPOTENT by construction: both classes of row are read back into the next run's sums, so a re-run
 * computes delta 0 and reversal 0 and writes nothing.
 *
 * SCOPE: the HIRE year only (isA2cFirstYear). From the next 1 Jan a2c resolves to 'calendar' and
 * openLeaveYear owns the full grant like any calendar type — one engine, no double-grant, no new
 * idempotency marker. Non-ANNUAL a2c types are never touched (EA s.60F full grant).
 *
 * Runs INSIDE the caller's transaction (takes the live `tx`), so HR's leave-type save and the correction
 * commit together. Frozen encashment snapshots are skipped (ADR-0069 — the DB trigger would abort the tx).
 * Substrate: one `leave.entitlement.recalculated` DomainEvent per corrected employment.
 */
export async function reprojectA2cEntitlement(
  tx: Tx,
  ctx: SessionContext,
  p: {
    leaveTypeId: string;
    /** Restrict to these employments; absent ⇒ every live employment the type can reach. */
    employmentIds?: string[];
    /** Tenant-local (MYT) "today" — the correction date. adcdf215: the active up-front figure is asOf-
     *  independent, but asOf still bounds the ledger window read below and gates the hire-year check. */
    asOf: string;
    /** Recorded on the event payload: what triggered the correction (e.g. 'year_cycle_override'). */
    trigger: string;
    /** 9e2a89e9 — the grade pair and the change's own effective date, threaded from
     *  `reprojectEntitlementForEmployment` so an a2c first-year employee's promotion leaves the SAME
     *  history row as everybody else's. Absent on every other caller, which writes no grades. See the
     *  notes on that function's parameters for why presence, not nullness, is the signal. */
    gradeBefore?: { gradeId: string | null };
    newGradeId?: string | null;
    changeEffectiveOn?: string | null;
    /** The background A2C job only: the Leave Year Type the save asked for, which the job's release will set
     *  together with these corrections (draft 5036). The engine computes exactly as if the type already had it. */
    yearCycleOverrideAs?: string | null;
  },
  /** The background A2C job (core/leave-follow-up-worker.ts) only: each corrected employee's history row and
   * `leave.entitlement.recalculated` event are handed here instead of being written, so the job writes them
   * once its staged ledger rows are released together. Ordinary callers write them as before. */
  sink?: A2cRecalcSink,
): Promise<{ affected: number; totalDelta: number; packBlocked: PackBlockedEmployment[] }> {
  p = { ...p, employmentIds: p.employmentIds?.slice(), ...(p.gradeBefore ? { gradeBefore: { ...p.gradeBefore } } : {}) };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  // Preserve this owner's historical empty-scope meaning: [] is unscoped here, unlike earned accrual.
  const protectedIds = (p.employmentIds ?? []).filter(Boolean);
  await lockLeaveCohortDependenciesTx(tx, ctx, { employmentIds: protectedIds.length ? protectedIds : undefined });
  await assertInformationLeavePeriodTx(tx,p.asOf,{employmentIds:protectedIds.length?protectedIds:undefined});
  const none = { affected: 0, totalDelta: 0, packBlocked: [] as PackBlockedEmployment[] };

  const [stored] = await tx
    // 9816a5ad step 2: the type's own rules ride along and are handed to the projection kernel below.
    // 7ee0135e revision 3: `role` rides along, as it decides which leave the benefit date split and the minimum are for.
    .select({ id: leaveType.id, code: leaveType.code, role: leaveType.role, yearCycleOverride: leaveType.yearCycleOverride, ...leaveTypeRuleColumns })
    .from(leaveType)
    .where(and(eq(leaveType.id, p.leaveTypeId), isNull(leaveType.archivedAt)))
    .limit(1);
  // 80f9d462 — with the rule row the release of that change will write (a trigger on `leave_type`), or the job would work the
  // days out under the Leave Cycle it is about to replace.
  const type = stored && p.yearCycleOverrideAs !== undefined
    ? { ...stored, yearCycleOverride: p.yearCycleOverrideAs, prorationRules: prorationRulesWithCycle(stored.prorationRules, p.yearCycleOverrideAs, p.asOf) }
    : stored;
  // No-op unless the type is actually on a2c today. Callers fire this on any move TO or FROM a2c; a move
  // AWAY simply hands the type back to the ordinary calendar engines from the next year-open.
  if (!type || type.yearCycleOverride !== A2C_OVERRIDE) return none;

  const yearStart = `${p.asOf.slice(0, 4)}-01-01`;
  const scopeIds = (p.employmentIds ?? []).filter(Boolean);
  const candidates = await tx
    .select({
      employmentId: employment.id,
      hiredOn: employment.hiredOn,
      // adcdf215: a first-year LEAVER's last day of service — threaded into the up-front kernel as the
      // serviceEnd cap so the correction prorates to their exit, never over-granting encashment / final pay.
      terminatedOn: employment.terminatedOn,
      ...leaveEmploymentEndColumns(),
      country: company.country,
      leaveCycle: company.leaveCycle,
      gradeId: employment.gradeId,
      companyId: employment.companyId,
    })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(
      and(
        lte(employment.hiredOn, p.asOf),
        or(isNull(employment.terminatedOn), gte(employment.terminatedOn, yearStart)),
        scopeIds.length > 0 ? inArray(employment.id, scopeIds) : undefined,
      ),
    );
  // The ONE window where a2c differs from a plain calendar type: the employee's hire year, ANNUAL only.
  const emps = candidates.filter((e) => isA2cFirstYear(type.yearCycleOverride, type.code, e.hiredOn, p.asOf));
  if (emps.length === 0) return none;
  const empIds = emps.map((e) => e.employmentId);

  // 6e9a126e — the entitlement TEMPLATE layer, resolved at `asOf`, so the a2c slice is taken off the SAME
  // resolved entitlement the grant engines would use. Release three removed the two reads that stood here
  // (the type's active `leave_policy` rows and the benefit-scheme resolver).
  const templates = await buildTemplateEntitlementResolver(tx, {
    employmentIds: empIds,
    leaveTypeIds: [p.leaveTypeId],
    asOf: p.asOf,
  });

  const windowSums = await a2cWindowSumsTx(tx, empIds, p.leaveTypeId, p.asOf);

  const frozenSet = await frozenSnapshotKeySet(tx, empIds, [p.leaveTypeId]);

  const reason = `${A2C_RECALC_REASON_PREFIX}:${p.leaveTypeId}`;
  let affected = 0;
  let totalDelta = 0;
  const packBlocked: PackBlockedEmployment[] = [];
  for (const e of emps) {
    const pack = packFor(e.country);
    if (!pack) {
      packBlocked.push({ employmentId: e.employmentId, country: e.country ?? null, reason: 'country_pack_inactive' });
      continue;
    }
    if (frozenSet.has(`${e.employmentId}|${p.leaveTypeId}`)) continue;

    const projected = projectExpectedEntitlement(
      {
        hiredOn: e.hiredOn,
        leaveCycle: resolveLeaveYearCycle(type.yearCycleOverride, e.leaveCycle) ?? null,
        gradeId: e.gradeId,
        companyId: e.companyId,
        // adcdf215: cap a first-year leaver's up-front figure at their last day of service.
        terminatedOn: leaveServiceEnd(e),
        companyCycle: e.leaveCycle,
        employmentEnd: e.employmentEnd,
        endRecordedAt: e.endRecordedAt,
      },
      type.code,
      (c, y) => pack.leave.entitlement(c, y),
      p.asOf,
      type.yearCycleOverride,
      // 9816a5ad step 2: every RULE comes from the leave TYPE; the template band supplies the DAYS.
      type,
      // 6e9a126e: this employee's winning template band — the only source of days there is.
      (years) => templates.gradeBandFor(e.employmentId, p.leaveTypeId, years),
      { keptBandForYears: (years) => templates.keptBandFor(e.employmentId, p.leaveTypeId, years), role: type.role },
    );
    if (!projected) continue;
    // 9e2a89e9 — the window rides along so the audit row's quoted date can be judged against the cycle
    // this projection is actually about (a per-type `yearCycleOverride` moves it).
    const { expected, windowStart, windowEnd } = projected;

    const { accrued, accrualDelta, reversal } = a2cCorrectionOf(expected, windowSums.get(e.employmentId));
    if (accrualDelta === 0 && reversal === 0) continue;

    let anchorRowId: string | null = null;
    if (accrualDelta !== 0) {
      const [row] = await tx
        .insert(leaveLedger)
        .values({
          tenantId: ctx.tenantId,
          employmentId: e.employmentId,
          leaveTypeId: p.leaveTypeId,
          // ACCRUAL-class — the whole point: `accrued` (YTD Entitled) counts only these entry types.
          entryType: 'accrual',
          days: accrualDelta.toFixed(2),
          effectiveOn: p.asOf,
          reason,
        })
        .returning({ id: leaveLedger.id });
      anchorRowId = row.id;
    }
    if (reversal !== 0) {
      const [row] = await tx
        .insert(leaveLedger)
        .values({
          tenantId: ctx.tenantId,
          employmentId: e.employmentId,
          leaveTypeId: p.leaveTypeId,
          entryType: 'adjustment',
          days: reversal.toFixed(2),
          effectiveOn: p.asOf,
          reason,
        })
        .returning({ id: leaveLedger.id });
      anchorRowId ??= row.id;
    }

    const auditRow = {
      tenantId: ctx.tenantId,
      employmentId: e.employmentId,
      leaveTypeId: p.leaveTypeId,
      previousEntitlement: accrued.toFixed(2),
      newEntitlement: expected.toFixed(2),
      delta: accrualDelta.toFixed(2),
      reason: p.trigger,
      effectiveOn: p.asOf,
      // Same rule as the profile-recalc kernel next door: a date outside the cycle these figures describe
      // is dropped, never clamped.
      changeEffectiveOn: changeDateWithinCycle(p.changeEffectiveOn, windowStart, windowEnd),
      previousGradeId: p.gradeBefore ? (p.gradeBefore.gradeId ?? null) : null,
      newGradeId: p.gradeBefore ? (p.newGradeId ?? null) : null,
      ledgerId: anchorRowId,
    };
    const recalculated = {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-ledger',
      aggregateId: anchorRowId!,
      eventType: 'leave.entitlement.recalculated',
      actor: actorOf(ctx),
      subjectEmploymentId: e.employmentId,
      payload: {
        employmentId: e.employmentId,
        leaveTypeId: p.leaveTypeId,
        before: accrued,
        after: expected,
        delta: accrualDelta,
        supersededReversal: reversal,
        cycleStart: yearStart,
        reason: 'a2c_recalc',
        trigger: p.trigger,
      },
    } satisfies Parameters<typeof appendEvent>[1];
    if (sink) sink.corrected(auditRow, recalculated);
    else {
      await tx.insert(leaveEntitlementRecalcAudit).values(auditRow);
      await appendEvent(tx, recalculated);
    }
    affected += 1;
    totalDelta = round2(totalDelta + accrualDelta + reversal);
  }
  return { affected, totalDelta, packBlocked };
}

/**
 * 9e2a89e9 — THE DATE A HISTORY ROW IS ALLOWED TO QUOTE, and why it is sometimes none.
 *
 * A recalc row carries four facts about ONE leave cycle: the entitlement before, the entitlement after,
 * the difference, and — new in this item — the date the underlying change took effect. The first three
 * always describe the cycle the recalc actually re-projected. The fourth comes from the caller and can
 * describe a DIFFERENT one.
 *
 * ⚠️ THE CASE THIS EXISTS FOR, MEASURED: a promotion effective 2025-12-15 recorded on 2026-09-11. The
 * recalc re-projects the CURRENT cycle — 2026 — and posts prev 14.00 / new 16.00 / delta +2.00 into it.
 * 2025 is closed and is never rewritten (every `projectExpectedEntitlement` caller's first invariant). So
 * a row reading "Took effect 15 Dec 2025" beside 2026's figures invites exactly one conclusion, that the
 * +2 landed in 2025, and it did not.
 *
 * SO AN OUT-OF-WINDOW DATE IS DROPPED, NOT CLAMPED. Clamping to `windowStart` would print "1 January
 * 2026", which is a date the change did not take effect on — a wrong value asserts something false, an
 * absent one asserts nothing (CLAUDE.md §8). With null the screen falls back to `effective_on` and reads
 * "Took effect 11 Sep 2026", which is precisely what happened: on that day we corrected the 2026 cycle.
 * The backdated effective date is NOT lost — it is the movement's own fact and Employment History carries
 * it; this column only ever spoke about the cycle these figures describe.
 *
 * Pure and exported so the rule has one definition and a test can reach it without a database.
 */
export function changeDateWithinCycle(
  changeEffectiveOn: string | null | undefined,
  windowStart: string,
  windowEnd: string,
): string | null {
  if (!changeEffectiveOn) return null;
  // ISO dates compare lexicographically, the same comparison the cycle window itself is filtered with.
  return changeEffectiveOn >= windowStart && changeEffectiveOn <= windowEnd ? changeEffectiveOn : null;
}

// ── What the leave year should have given, read only (R45 7527ea5f, extracted by 7ee0135e revision 3) ─────────
/** The employment facts the plan is worked out from; the caller has read and, if it writes, locked them. */
export type EntitlementPlanEmployment = {
  employmentId: string;
  hiredOn: string;
  gradeId: string | null;
  companyId: string;
  terminatedOn: string | null;
  country: string | null;
  leaveCycle: string | null;
  /** 80f9d462 (`leaveEmploymentEndColumns`). */
  employmentEnd: string | null;
  endRecordedAt: Date | string | null;
};
/** A leave type as the plan reads it: its own rules ride along (`leaveTypeRuleColumns`). */
export type EntitlementPlanType = LeaveTypeRules & LeaveEarningRow & {
  id: string;
  name: string;
  i18n: unknown;
  code: string;
};
export type EntitlementPlanLine = {
  type: EntitlementPlanType;
  /**
   * `given` — the leave year has been given (it holds a grant), so a difference is corrected.
   * `not_given` — nothing was granted yet this leave year: the grant engines will, so nothing is posted here.
   * `a2c_first_year` — the Anniversary to Calendar first year, corrected by `reprojectA2cEntitlement`.
   * `frozen` — the balance is frozen for encashment (ADR-0069) and is never touched.
   * `no_opinion` — nothing resolves for this employee, or the type is not configured: never touched either.
   */
  state: 'given' | 'not_given' | 'a2c_first_year' | 'frozen' | 'no_opinion';
  projected: ReturnType<typeof projectExpectedEntitlement>;
  /** Already given inside the leave year `projected` describes. */
  alreadyPosted: number;
  /** What a correction would post on top of it: `projected.expected` less `alreadyPosted`, or 0 where nothing is. */
  delta: number;
  /** `a2c_first_year` only: the second row that correction posts, which cancels the superseded system rows. */
  reversal: number;
};

/**
 * WHAT EACH LEAVE TYPE SHOULD HAVE GIVEN ONE EMPLOYEE BY `asOf`, AGAINST WHAT IT HAS GIVEN — the planning half of
 * `reprojectEntitlementForEmployment`, unchanged and read only, so a screen can show the exact correction before it is made
 * (7ee0135e revision 3: the leave benefit date shows both answers side by side and then saves one of them).
 *
 * `lines(false)` answers as if the employee had no leave benefit date. Both answers come from the same reads: the resolver
 * is built once, with the benefit dates the caller names (`ResolverBenefitDates`).
 */
export type EntitlementPlan = {
  lines(withBenefitDate?: boolean): EntitlementPlanLine[];
  /** The same projection for the last day of the leave year `asOf` falls in: the whole year's days of an earned type. */
  atYearEnd(type: EntitlementPlanType, withBenefitDate: boolean): ReturnType<typeof projectExpectedEntitlement>;
  /** The same with the benefit date for a later day, on the tables and rules of `asOf`: what a date still to come will give. */
  onLaterDay(type: EntitlementPlanType, day: string): ReturnType<typeof projectExpectedEntitlement>;
};
export async function readEntitlementPlanTx(
  tx: Tx,
  ctx: SessionContext,
  emp: EntitlementPlanEmployment,
  asOf: string,
  benefitDates: ResolverBenefitDates,
  /** Also read what an a2c first year has been given, so its line carries the correction `reprojectA2cEntitlement` would
   *  post. That function reads it again for itself; the ordinary recalculation therefore does not ask for it here.
   *  `leaveTypeIds`: these leave types only. A leave year opened ahead holds the days of some types and not of others. */
  opts: { a2cFirstYear?: boolean; leaveTypeIds?: readonly string[] } = {},
): Promise<EntitlementPlan> {
  const pack = packFor(emp.country);
  const nothing: EntitlementPlan = { lines: () => [], atYearEnd: () => null, onLaterDay: () => null };
  if (!pack) return nothing;
  // Active leave types (a type with no accrual row this cycle is skipped by the materialized guard).
  // Leave Year Type override (e1a51aea): yearCycleOverride resolves each type's effective cycle below.
  const types = await tx
    // 9816a5ad step 2: the type's own rules ride along and are handed to the projection kernel below.
    // r299 (3de1453a), 54667f1a: with what `earningNotInUse` asks below.
    .select({ id: leaveType.id, name: leaveType.name, i18n: leaveType.i18n, ...leaveEarningColumns, ...leaveTypeRuleColumns })
    .from(leaveType)
    .where(and(eq(leaveType.tenantId, ctx.tenantId), isNull(leaveType.archivedAt), opts.leaveTypeIds ? inArray(leaveType.id, [...opts.leaveTypeIds]) : undefined))
    // One order, whatever the database returns first: the Benefit Effective card shows the types in it, and Save compares the
    // plan with the one HR saw (core/leave-benefit-date.ts).
    .orderBy(leaveType.name, leaveType.id);
  if (types.length === 0) return nothing;
  const typeIds = types.map((t) => t.id);

  // THE ENTITLEMENT TEMPLATE LAYER for this ONE employment, resolved at `asOf`. Release three removed
  // the two reads that stood here (every type's active `leave_policy` rows, and this employment's
  // effective benefit scheme), so this is the whole entitlement resolution now.
  //
  // This is the path an ordinary profile save triggers, so it is the path the "no opinion" guard has
  // to be right on: a template that resolves is an OPINION and its days are what the projection
  // expects; NOTHING resolving means post nothing at all, never zero.
  const templates = await buildTemplateEntitlementResolver(tx, {
    employmentIds: [emp.employmentId],
    leaveTypeIds: typeIds,
    asOf,
    benefitDates,
  });

  // This employment's ledger across all types (accrual grants + prior recalc adjustments) — the
  // trailing ~12 months covers every possible cycle start (calendar Jan-1 and any anniversary month).
  //
  // c8052ae3 — THE FETCH IS BOUNDED AT BOTH ENDS NOW, and `accrualTo` is the exact mirror of
  // `accrualFrom`. The current cycle can start no later than asOf's own month-start (anniversary,
  // hire month ≤ asOf month), so it can end no later than one year after that — which is precisely
  // `accrualTo`. Every possible current cycle is inside [accrualFrom, accrualTo]; a grant written
  // ahead for a LATER leave year is not, and can no longer be read as "already granted this cycle".
  // The per-type `[windowStart, windowEnd]` filter below is the load-bearing bound; this one keeps
  // the query from dragging years of future-dated rows into memory to be discarded in JS.
  const accrualFrom = `${Number(asOf.slice(0, 4)) - 1}-${asOf.slice(5, 7)}-01`;
  const accrualTo = `${Number(asOf.slice(0, 4)) + 1}-${asOf.slice(5, 7)}-01`;
  /** 54667f1a — earns over the year and is not Annual Leave, whose recalculation is unchanged. */
  const earnsAsOther = (type: EntitlementPlanType) => !isEarnedAccrualType(type) && earnsOverYear(type);
  const ledgerRows = await tx
    .select({
      leaveTypeId: leaveLedger.leaveTypeId,
      entryType: leaveLedger.entryType,
      days: leaveLedger.days,
      effectiveOn: leaveLedger.effectiveOn,
      createdAt: leaveLedger.createdAt,
    })
    .from(leaveLedger)
    .where(
      and(
        eq(leaveLedger.employmentId, emp.employmentId),
        inArray(leaveLedger.leaveTypeId, typeIds),
        // 54667f1a: from 1 January where a type that is not Annual Leave earns, as the credit run reads them.
        gte(leaveLedger.effectiveOn, types.some(earnsAsOther) ? `${accrualFrom.slice(0, 4)}-01-01` : accrualFrom),
        lte(leaveLedger.effectiveOn, accrualTo),
        // r389 (62a1bec1): the one shared "already granted" predicate — byte-identical to the
        // `accrual OR recalc adjustment` it replaces, and the base the read model's Earned is built on.
        entitlementGrantedRowCond(),
      ),
    );
  const ledgerByType = new Map<string, (GivenDays & { entryType: string })[]>();
  for (const r of ledgerRows) {
    const row = { entryType: r.entryType, days: Number(r.days), effectiveOn: r.effectiveOn, createdAt: r.createdAt };
    const arr = ledgerByType.get(r.leaveTypeId);
    if (arr) arr.push(row);
    else ledgerByType.set(r.leaveTypeId, [row]);
  }

  // ADR-0069: never touch a balance frozen for encashment (the DB trigger would abort the whole tx).
  const frozenSet = await frozenSnapshotKeySet(tx, [emp.employmentId], typeIds);

  // b3a88b4c — a type that follows Replacement Credit has nothing to re-project: only a credit gives its days.
  const following = await followingLeaveTypeIdsTx(tx, ctx, types);

  const considered = types.filter((type) => {
    if (following.has(type.id)) return false;
    // ea12f4c1 — a No Balance type gives no days, so days it granted before stay exactly as they are.
    if (leaveTypeHasNoBalance(type)) return false;
    // r299 (3de1453a), 54667f1a — THE SAME BOUNDARY AS accrueEarnedLeave. A stored earned method that is not in use posts
    // nothing: the credit run does not visit the type and the year opening skips it (outcome 'earned_method'), so
    // correcting it here would be the one path left adding days nobody chose. Leave Balance Health names it.
    if (earningNotInUse(type)) return false;
    // 2e1666ba Part 3 — an Event / Lifetime Quota type is never granted by year, so there is nothing to re-project.
    return type.yearCycleOverride !== EVENT_CYCLE_OVERRIDE;
  });
  const isA2c = (type: EntitlementPlanType) => isA2cFirstYear(type.yearCycleOverride, type.code, emp.hiredOn, asOf);
  const a2cSums = new Map<string, A2cWindowSums | undefined>();
  if (opts.a2cFirstYear) {
    for (const type of considered.filter(isA2c)) {
      a2cSums.set(type.id, (await a2cWindowSumsTx(tx, [emp.employmentId], type.id, asOf)).get(emp.employmentId));
    }
  }

  const project = (type: EntitlementPlanType, on: string, withBenefitDate: boolean) =>
    projectExpectedEntitlement(
      {
        hiredOn: emp.hiredOn,
        // Leave Year Type override (e1a51aea): the kernel receives the EFFECTIVE cycle for this type — a
        // per-type 'a2a'/'c2c' override wins; null falls back to the company cycle (byte-identical).
        leaveCycle: resolveLeaveYearCycle(type.yearCycleOverride, emp.leaveCycle) ?? null,
        gradeId: emp.gradeId,
        companyId: emp.companyId,
        // The a2c first year alone is capped at the last day of service, as the function that corrects it does.
        ...(isA2c(type) ? { terminatedOn: leaveServiceEnd(emp) } : {}),
        // 54667f1a: nobody earns other leave after the last day of service. 80f9d462: nor Annual Leave, for a last day recorded
        // since migration 11170, as the credit run counts it.
        ...(earnsAsOther(type) || emp.endRecordedAt != null ? { earnsUntil: leaveServiceEnd(emp) } : {}),
        companyCycle: emp.leaveCycle,
        employmentEnd: emp.employmentEnd,
        endRecordedAt: emp.endRecordedAt,
      },
      type.code,
      (c, y) => pack.leave.entitlement(c, y),
      on,
      // f3a64d90: the RAW override — 'a2c' day-slices the hire-year ANNUAL projection.
      type.yearCycleOverride,
      // 9816a5ad step 2: every RULE comes from the leave TYPE; the template band supplies the DAYS.
      type,
      // 6e9a126e: this employee's winning template band — the only source of days there is.
      (years) => templates.gradeBandFor(emp.employmentId, type.id, years, withBenefitDate ? on : null),
      withBenefitDate
        ? { keptBandForYears: (years) => templates.keptBandFor(emp.employmentId, type.id, years), role: type.role }
        : undefined,
    );

  const lineFor = (type: EntitlementPlanType, withBenefitDate: boolean): EntitlementPlanLine => {
    const none = { type, projected: null, alreadyPosted: 0, delta: 0, reversal: 0 };
    if (frozenSet.has(`${emp.employmentId}|${type.id}`)) return { ...none, state: 'frozen' };
    const projected = project(type, asOf, withBenefitDate);
    if (!projected) return { ...none, state: 'no_opinion' };
    if (isA2c(type)) {
      if (!opts.a2cFirstYear) return { ...none, projected, state: 'a2c_first_year' };
      const { accrued, accrualDelta, reversal } = a2cCorrectionOf(projected.expected, a2cSums.get(type.id));
      return { type, projected, state: 'a2c_first_year', alreadyPosted: accrued, delta: accrualDelta, reversal };
    }
    // ⚠️ c8052ae3 — THE CLOSED INTERVAL. This filter read `>= windowStart` ONLY, and that single
    // missing bound is the whole of the reported fault: a tenant with the 2027 and 2028 leave years
    // already opened had those years' 1-January accruals summed into `alreadyPosted` as though they
    // were this cycle's, so `expected − alreadyPosted` came out as a large NEGATIVE and every ordinary
    // profile save (grade, employment details, confirmation) posted a clawback. Measured on production:
    // Hospitalization read 180.00 already-granted against a 60.00 expectation and posted −120.00.
    // Both ends, always — a row dated outside this cycle belongs to the cycle that owns it.
    const inWindow = (ledgerByType.get(type.id) ?? []).filter(
      (r) => r.effectiveOn >= projected.windowStart && r.effectiveOn <= projected.windowEnd,
    );
    // Materialized-only guard: no `accrual` row this cycle ⇒ nothing granted yet ⇒ nothing to correct.
    if (!inWindow.some((r) => r.entryType === 'accrual')) return { ...none, projected, state: 'not_given' };
    const posted = round2(inWindow.reduce((sum, r) => sum + r.days, 0));
    if (!earnsAsOther(type)) return { type, projected, state: 'given', alreadyPosted: posted, delta: round2(projected.expected - posted), reversal: 0 };
    // 54667f1a — days given before the type started to earn count (`daysGivenBeforeEarning`). A recalculation takes back nothing
    // because the method, or the table, has earned less by now: only what is above one year's entitlement is corrected, as for
    // leave given up front. What is still to come this year is counted against it.
    const policy = applyLeaveTypeRules(policyFromTemplateBand({ fromYears: 0, toYears: null, days: projected.annualDays }), type)!;
    const { ahead } = daysGivenBeforeEarningOf({
      type, rows: ledgerByType.get(type.id) ?? [], policy, annualDays: projected.annualDays, cycleStart: projected.windowStart,
      hiredOn: emp.hiredOn, leaveCycle: resolveLeaveYearCycle(type.yearCycleOverride, emp.leaveCycle), serviceEnd: leaveServiceEnd(emp),
    });
    const alreadyPosted = round2(posted + ahead);
    const upFront = creditRoundingFor({ ...policy, method: undefined });
    const wholeYear = Math.max(projected.annualDays, applyRounding(projected.annualDays, upFront.method, upFront.threshold, upFront.bands));
    // Days credited after a last day of service that was recorded late were never earned.
    const lastDay = leaveServiceEnd(emp);
    const afterService = inWindow.reduce((sum, r) => (lastDay !== null && r.effectiveOn > lastDay ? sum + r.days : sum), 0);
    const expected = Math.max(projected.expected, Math.min(round2(alreadyPosted - afterService), wholeYear));
    return { type, projected: { ...projected, expected }, state: 'given', alreadyPosted, delta: round2(expected - alreadyPosted), reversal: 0 };
  };

  return {
    lines: (withBenefitDate = true) => considered.map((type) => lineFor(type, withBenefitDate)),
    atYearEnd: (type, withBenefitDate) => {
      const today = project(type, asOf, withBenefitDate);
      return today && isEarnedMethod(type.accrualMethod) ? project(type, today.windowEnd, withBenefitDate) : today;
    },
    onLaterDay: (type, day) => project(type, day, true),
  };
}

/**
 * The later leave years that were already opened, each with the leave types given in it. Leave given up front is granted by
 * calendar year on its first day (`openLeaveYear`), so a later year starts on 1 January. Leave earned through the year has
 * no days in a year that has not begun.
 */
export async function leaveYearsAheadTx(tx: Tx, employmentId: string, types: readonly { id: string; accrualMethod?: string | null }[], today: string) {
  const upFront = types.filter((type) => !isEarnedMethod(type.accrualMethod)).map((type) => type.id);
  if (!upFront.length) return [];
  const year = sql<string>`extract(year from ${leaveLedger.effectiveOn})::text`;
  const rows = await tx
    .selectDistinct({ year, leaveTypeId: leaveLedger.leaveTypeId })
    .from(leaveLedger)
    .where(
      and(
        eq(leaveLedger.employmentId, employmentId),
        inArray(leaveLedger.leaveTypeId, upFront),
        eq(leaveLedger.entryType, 'accrual'),
        sql`${leaveLedger.effectiveOn} > ${`${today.slice(0, 4)}-12-31`}::date`,
      ),
    )
    .orderBy(year, leaveLedger.leaveTypeId);
  const byYear = new Map<string, string[]>();
  for (const row of rows) byYear.set(row.year, [...(byYear.get(row.year) ?? []), row.leaveTypeId]);
  return [...byYear].map(([ahead, leaveTypeIds]) => ({ asOf: `${ahead}-01-01`, leaveTypeIds }));
}

// ── Profile-change recalculation (R45 7527ea5f) ────────────────────────────────────────────────────
/**
 * Automatic Leave Entitlement Recalculation on profile / eligibility change (R45 7527ea5f).
 *
 * The counterpart to `reprojectEntitlementForLeaveTypeCohort`: that path fires when the CONFIGURATION
 * moves; THIS path fires when the EMPLOYEE's own profile moves — grade, department, position, employment
 * type, confirmation status, or hire date — any of which can change which eligibility rule matches them
 * (a promotion into a grade a different table covers, passing probation, a corrected hire date shifting
 * the service band). For the ONE changed employment
 * it re-projects the current cycle across every active leave type and posts a compensating `adjustment`
 * (reason `sys:profile_recalc:<employmentId>`) for the delta between what the corrected profile SHOULD have
 * materialized to `asOf` and what the ledger already holds — then records an audit-history row and appends
 * one `leave.entitlement.recalculated` DomainEvent per corrected type.
 *
 * Same invariants as every other `projectExpectedEntitlement` caller:
 *  - CURRENT cycle only (closed prior years, governed by their year-open version, are never rewritten).
 *  - MATERIALIZED-only: a type with no `accrual` row this cycle is skipped (the grant engines will grant
 *    from the new profile when they next run; posting here would double-grant).
 *  - NO OPINION IS NOT ZERO: a type for which nothing resolves is SKIPPED, never clawed back to 0.
 *  - IDEMPOTENT: prior `sys:policy_recalc:*` AND `sys:profile_recalc:*` adjustments count into
 *    `alreadyPosted`, so re-running after a no-op profile save computes delta 0 and posts nothing.
 *  - FROZEN encashment snapshots are skipped (the DB trigger would abort the tx).
 *
 * Runs in its OWN transaction AFTER the profile write has committed (called best-effort from the personnel
 * actions), so a recalc hiccup never blocks the profile edit — the correction is idempotent and self-heals
 * on the next trigger. `trigger` names the profile field that moved (recorded on the audit row + event).
 */
export async function reprojectEntitlementForEmployment(
  ctx: SessionContext,
  p: {
    employmentId: string;
    asOf?: string;
    trigger: string;
    /**
     * 9e2a89e9 — WHAT THE GRADE WAS BEFORE, declared by the caller, so the history row can name both
     * grades instead of only the machine trigger.
     *
     * ⚠️ ITS PRESENCE IS THE SIGNAL, which is why it is an object rather than a bare nullable id: "no
     * grade before" and "this caller is not telling me about a grade change" are different statements,
     * and only the first should put grades on the row. A configuration-triggered cohort recalc omits it,
     * so its rows carry no grades — writing today's grade into `new_grade_id` there would read as a
     * promotion that never happened.
     *
     * The caller has it and this function does not: by the time a recalc runs the profile write has
     * already committed, so `employment.grade_id` read here is the NEW grade. Re-deriving the old one
     * from the event trail would be a second reader of the movement history to keep in step with
     * corrections and reversals.
     */
    gradeBefore?: { gradeId: string | null };
    /**
     * 9e2a89e9 — THE DATE THE CHANGE TOOK EFFECT, when the caller knows it (a movement's effective date).
     * Recorded on the AUDIT row only.
     *
     * ⚠️ IT IS NOT `asOf` AND MUST NOT BECOME IT. `asOf` decides WHAT IS PROJECTED — the cycle, the
     * service band, the window the already-posted days are summed over. Passing a backdated effective
     * date there would change the arithmetic, which is money and is not what the approved plan promises.
     * The ledger row's own `effectiveOn` stays at `asOf` for the same reason.
     */
    changeEffectiveOn?: string | null;
    /** 7ee0135e revision 3 — these leave types only: a leave year opened ahead of today, corrected from its own first day
     *  (`asOf`), for the types that were given in it. Absent = every type, as always. */
    leaveTypeIds?: readonly string[];
  },
  /** Atomic Movement import composes ledger/audit with its employee sequence; ordinary callers
   * retain their existing independent transaction and best-effort orchestration. */
  outerTx?: Tx,
): Promise<{ affected: number; totalDelta: number }> {
  p = { ...p, ...(p.gradeBefore ? { gradeBefore: { ...p.gradeBefore } } : {}) };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  const asOf = p.asOf ?? todayInKualaLumpur();
  const none = { affected: 0, totalDelta: 0 };
  const run=async(tx:Tx)=>{
    // One employment's entitlement ledger. Its employment lock below serialises the read-recalculate-write;
    // configuration only has to stay stable, so this shares the Access lock and waits for short holders.
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
    // 1. Resolve the employment + its company's country/leave-cycle context.
    const readEmployment = () => tx
      .select({
        employmentId: employment.id,
        hiredOn: employment.hiredOn,
        gradeId: employment.gradeId,
        companyId: employment.companyId,
        terminatedOn: employment.terminatedOn,
        ...leaveEmploymentEndColumns(),
        country: company.country,
        leaveCycle: company.leaveCycle,
      })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    const [emp] = await readEmployment();
    if (!emp) return none;
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, [p.employmentId]);
    const [currentEmployment] = await readEmployment();
    if (!currentEmployment || JSON.stringify(emp) !== JSON.stringify(currentEmployment)) {
      throw new LeaveDependencyUnavailable();
    }
    await assertInformationLeavePeriodTx(tx,asOf,{employmentIds:[p.employmentId]});
    const pack = packFor(emp.country);
    if (!pack) return none;
    // Same live-in-cycle window guard the granting engines use: pre-hire or terminated-before-this-year
    // employments have nothing to correct in the current cycle.
    const yearStart = `${asOf.slice(0, 4)}-01-01`;
    if (emp.hiredOn > asOf) return none;
    // 80f9d462 — a last day recorded since migration 11170 does: this leave year may have been opened before it was known.
    if (emp.terminatedOn != null && emp.terminatedOn < yearStart && emp.endRecordedAt === null) return none;

    // 2. What every leave type should have given by `asOf` against what it has given (`readEntitlementPlanTx`): read
    //    only, and shared with the leave benefit date's comparison, which must show exactly what this posts.
    const plan = await readEntitlementPlanTx(tx, ctx, emp, asOf, 'live', { leaveTypeIds: p.leaveTypeIds });
    let affected = 0;
    let totalDelta = 0;
    for (const { type, projected, state, alreadyPosted, delta } of plan.lines()) {
      if (!projected) continue;
      const { expected, windowStart, windowEnd } = projected;

      // f3a64d90: DELEGATE a2c's first ANNUAL year to reprojectA2cEntitlement — it posts ACCRUAL-class rows
      // (this path's `adjustment` never moves YTD Entitled) and reconciles the superseded system rows.
      if (state === 'a2c_first_year') {
        const a2c = await reprojectA2cEntitlement(tx, ctx, {
          leaveTypeId: type.id,
          employmentIds: [p.employmentId],
          asOf,
          trigger: p.trigger,
          // 9e2a89e9 — the same record, whichever kernel posts the correction. `newGradeId` is passed
          // explicitly because that function sweeps a cohort and cannot read one employment's grade.
          gradeBefore: p.gradeBefore,
          newGradeId: emp.gradeId ?? null,
          changeEffectiveOn: p.changeEffectiveOn ?? null,
        });
        affected += a2c.affected;
        totalDelta = round2(totalDelta + a2c.totalDelta);
        continue;
      }
      if (state !== 'given' || delta === 0) continue;

      const [row] = await tx
        .insert(leaveLedger)
        .values({
          tenantId: ctx.tenantId,
          employmentId: p.employmentId,
          leaveTypeId: type.id,
          entryType: 'adjustment',
          days: delta.toFixed(2),
          effectiveOn: asOf,
          reason: `${PROFILE_RECALC_REASON_PREFIX}:${p.employmentId}`,
        })
        .returning({ id: leaveLedger.id });
      // Audit-history row (the human-readable trail: previous → new entitlement, why, effective date).
      // 9e2a89e9 — plus the two GRADES the change moved between and the date it TOOK EFFECT, when the
      // caller declared them. `effectiveOn` keeps its meaning (when the correction was posted);
      // `changeEffectiveOn` carries the other date, and the screen prints the second falling back to the
      // first. The grades are written as a PAIR or not at all — see `gradeBefore` on the signature.
      await tx.insert(leaveEntitlementRecalcAudit).values({
        tenantId: ctx.tenantId,
        employmentId: p.employmentId,
        leaveTypeId: type.id,
        previousEntitlement: alreadyPosted.toFixed(2),
        newEntitlement: expected.toFixed(2),
        delta: delta.toFixed(2),
        reason: p.trigger,
        effectiveOn: asOf,
        // Only when it describes the cycle these figures describe — see `changeDateWithinCycle`.
        changeEffectiveOn: changeDateWithinCycle(p.changeEffectiveOn, windowStart, windowEnd),
        previousGradeId: p.gradeBefore ? (p.gradeBefore.gradeId ?? null) : null,
        newGradeId: p.gradeBefore ? (emp.gradeId ?? null) : null,
        ledgerId: row.id,
      });
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-ledger',
        aggregateId: row.id,
        eventType: 'leave.entitlement.recalculated',
        actor: actorOf(ctx),
        subjectEmploymentId: p.employmentId,
        payload: {
          employmentId: p.employmentId,
          leaveTypeId: type.id,
          before: alreadyPosted,
          after: expected,
          delta,
          cycleStart: windowStart,
          reason: 'profile_recalc',
          trigger: p.trigger,
        },
      });
      affected += 1;
      totalDelta = round2(totalDelta + delta);
    }
    return { affected, totalDelta };
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

/**
 * bc36c768 — THE CATCH-UP TRIGGER, fired when a leave type's earning method is saved and the
 * NOT-CONFIGURED marker is cleared, and (6e9a126e release three) when an entitlement TEMPLATE or an
 * ELIGIBILITY RULE for the type is written. It is the only configuration-side cohort recalc left: the
 * scheme-side one (`reprojectEntitlementForSchemeCohort`) and the policy-side one
 * (`reprojectEntitlementForPolicy`) went with the tables that triggered them.
 *
 * WHY IT HAD TO BE BUILT RATHER THAN ASSUMED. The reporter is promised that an employee hired while a
 * type is unconfigured is credited +0.00 and loses nothing, because configuring the type "then runs a
 * one-off correction across everyone on it, there and then". No code provided that: `setLeaveTypeRules`
 * did `tx.update` + `appendEvent` and returned, with no reprojection anywhere. A type set back to None
 * would therefore have sat at +0.00 for every affected joiner until some unrelated event happened to fire
 * `reprojectEntitlementForEmployment` for them. The whole safety argument for the NOT-CONFIGURED state is
 * that its under-credit CORRECTS ITSELF; this is what makes that sentence true.
 *
 * COHORT RESOLUTION IS A DELIBERATE SUPERSET — every live employment, not only those an eligibility rule
 * for this type matches. An unaffected employee computes delta 0 and posts nothing, whereas a cohort
 * filter that got the resolution order subtly wrong would silently leave someone at +0.00 with no signal. (It is also the honest shape:
 * `reprojectEntitlementForEmployment` recalculates ALL of an employment's types in one pass, so there is
 * no per-type narrowing to be had inside it either. `leaveTypeId` is carried for the audit trigger and
 * because a future narrowing belongs behind this signature, not beside it.)
 *
 * MUST BE CALLED AFTER THE CONFIG-WRITE TRANSACTION HAS COMMITTED, never inside it — each per-employee
 * recalc opens its OWN transaction and reads the committed configuration, so calling it inside the write
 * would have every employee reproject against the PRE-save rules. The action does this, and a test
 * asserts the ordering rather than trusting the call site.
 *
 * BLAST RADIUS, stated to the reporter in plain words: this posts `sys:profile_recalc:` rows for everyone
 * on that leave type at the moment the method is saved. That is the moment balances move, and it is
 * deliberate — configure a leave type when you are ready for balances to change, not mid-pay-run.
 *
 * ⚠️ WHAT IT DOES NOT REACH, and this is a real gap rather than a caveat. `reprojectEntitlementForEmployment`
 * carries a MATERIALIZED-ONLY guard ("no accrual row this cycle ⇒ nothing granted yet ⇒ nothing to
 * correct"), so an employee hired DURING the unconfigured window — who by construction has no accrual row
 * on that type — is skipped by this catch-up. Precisely who that affects: a joiner during the window on a
 * type later configured as NONE (the lump path). An EARNED type catches them up on the very next accrual
 * run, which has no such guard and grants from zero; a lump joiner waits for the next year-open. The
 * EXISTING workforce, which is who the reset is really about, is trued up correctly.
 *
 * Removing the materialized-only guard is NOT the fix to reach for: it is shared by both recalc kernels,
 * it is what stops a reproject fabricating grants for cycles no engine ever materialised, and 49809272's
 * tests pin it. Closing this properly means re-running the HIRE GRANT for the affected joiners, which is a
 * new writer and its own item. test/leave-earning-method-simplified.test.ts pins the gap so it cannot be
 * quietly forgotten or quietly "fixed" by loosening the guard.
 *
 * Sequential + best-effort per employee (log and continue): a rare admin operation, and one frozen or
 * hiccuping employment must never abort the rest of the cohort.
 */
/** Who a leave-type cohort recalculation visits, in the order it visits them: read-only candidate resolution (no
 * events — CLAUDE.md skip rule) with the SAME live-in-cycle window guard the granting engines use;
 * reprojectEntitlementForEmployment re-checks it per employment anyway. Shared with the background job. */
export async function leaveTypeCohortRecalcCandidatesTx(tx: Tx, asOf: string): Promise<string[]> {
  const yearStart = `${asOf.slice(0, 4)}-01-01`;
  const rows = await tx
    .select({ id: employment.id })
    .from(employment)
    .where(
      and(
        lte(employment.hiredOn, asOf),
        or(isNull(employment.terminatedOn), gte(employment.terminatedOn, yearStart)),
      ),
    );
  return rows.map((r) => r.id);
}

export async function reprojectEntitlementForLeaveTypeCohort(
  ctx: SessionContext,
  p: { leaveTypeId: string; trigger: string; asOf?: string },
): Promise<{ employees: number; affected: number; totalDelta: number }> {
  const asOf = p.asOf ?? todayInKualaLumpur();
  const empIds = await withTenant(ctx, (tx) => leaveTypeCohortRecalcCandidatesTx(tx, asOf));

  let affected = 0;
  let totalDelta = 0;
  for (const employmentId of empIds) {
    try {
      const res = await reprojectEntitlementForEmployment(ctx, { employmentId, asOf, trigger: p.trigger });
      affected += res.affected;
      totalDelta = round2(totalDelta + res.totalDelta);
    } catch (e) {
      // Best-effort per employee: the recalc is idempotent and self-heals on the next trigger — one
      // failing employment must not abort the rest of the cohort.
      console.error(`leave-type-cohort recalc failed for employment ${employmentId} (type ${p.leaveTypeId}):`, e);
    }
  }
  return { employees: empIds.length, affected, totalDelta };
}

/**
 * R45 7527ea5f — the profile-change recalculation history for one employment (newest first), joined to
 * the leave-type name for display. Read-only (RLS: tenant-read), no events.
 *
 * 9e2a89e9 — it now also answers WHICH GRADES the change moved between and WHEN THAT CHANGE TOOK EFFECT.
 * Both grade joins are LEFT joins and the id is returned beside the name: the audit row carries no
 * foreign key (a grade may be archived or deleted, and a history that tidying the catalogue can erase is
 * not a history), so "the grade is gone" must render as an em dash rather than dropping the whole row —
 * which an inner join would do, silently, to exactly the oldest records.
 *
 * `tookEffectOn` is the one date a screen should print: the change's own effective date where the writer
 * knew it, otherwise the date the correction was posted. Both are returned so a reader can tell which it
 * got, and `effectiveOn` keeps its original meaning for every row ever written.
 */
export async function listEntitlementRecalcAudit(
  ctx: SessionContext,
  employmentId: string,
  existingTx?: Tx,
): Promise<
  {
    id: string;
    leaveTypeId: string;
    leaveTypeName: string;
    previousEntitlement: number;
    newEntitlement: number;
    delta: number;
    reason: string;
    effectiveOn: string;
    /** 9e2a89e9 — when the underlying change took effect, or null where the writer had no such date. */
    changeEffectiveOn: string | null;
    /** `changeEffectiveOn ?? effectiveOn` — what the "Took effect" column prints. */
    tookEffectOn: string;
    previousGradeId: string | null;
    newGradeId: string | null;
    /** Null when no grade pair was recorded, AND when the grade has since left the catalogue. */
    previousGradeName: string | null;
    newGradeName: string | null;
    /** True when this row records a grade change at all — the two names may still be null (deleted). */
    gradeChanged: boolean;
    createdAt: string;
  }[]
> {
  return withLeaveTx(ctx, existingTx, async (tx) => {
    const previousGrade = aliasedTable(jobGrade, 'previous_grade');
    const newGrade = aliasedTable(jobGrade, 'new_grade');
    const rows = await tx
      .select({
        id: leaveEntitlementRecalcAudit.id,
        leaveTypeId: leaveEntitlementRecalcAudit.leaveTypeId,
        leaveTypeName: leaveType.name,
        previousEntitlement: leaveEntitlementRecalcAudit.previousEntitlement,
        newEntitlement: leaveEntitlementRecalcAudit.newEntitlement,
        delta: leaveEntitlementRecalcAudit.delta,
        reason: leaveEntitlementRecalcAudit.reason,
        effectiveOn: leaveEntitlementRecalcAudit.effectiveOn,
        changeEffectiveOn: leaveEntitlementRecalcAudit.changeEffectiveOn,
        previousGradeId: leaveEntitlementRecalcAudit.previousGradeId,
        newGradeId: leaveEntitlementRecalcAudit.newGradeId,
        previousGradeName: previousGrade.name,
        newGradeName: newGrade.name,
        createdAt: leaveEntitlementRecalcAudit.createdAt,
      })
      .from(leaveEntitlementRecalcAudit)
      .innerJoin(leaveType, eq(leaveType.id, leaveEntitlementRecalcAudit.leaveTypeId))
      .leftJoin(previousGrade, eq(previousGrade.id, leaveEntitlementRecalcAudit.previousGradeId))
      .leftJoin(newGrade, eq(newGrade.id, leaveEntitlementRecalcAudit.newGradeId))
      .where(
        and(
          eq(leaveEntitlementRecalcAudit.tenantId, ctx.tenantId),
          eq(leaveEntitlementRecalcAudit.employmentId, employmentId),
        ),
      )
      .orderBy(desc(leaveEntitlementRecalcAudit.createdAt));
    return rows.map((r) => ({
      id: r.id,
      leaveTypeId: r.leaveTypeId,
      leaveTypeName: r.leaveTypeName,
      previousEntitlement: Number(r.previousEntitlement),
      newEntitlement: Number(r.newEntitlement),
      delta: Number(r.delta),
      reason: r.reason,
      effectiveOn: r.effectiveOn,
      changeEffectiveOn: r.changeEffectiveOn ?? null,
      tookEffectOn: r.changeEffectiveOn ?? r.effectiveOn,
      previousGradeId: r.previousGradeId ?? null,
      newGradeId: r.newGradeId ?? null,
      previousGradeName: r.previousGradeName ?? null,
      newGradeName: r.newGradeName ?? null,
      // A grade CHANGE was recorded when either id is present. "From no grade to GRADE 16" is a real
      // change and its `previousGradeId` is legitimately null, so presence of either is the test.
      gradeChanged: r.previousGradeId != null || r.newGradeId != null,
      createdAt: r.createdAt.toISOString(),
    }));
  });
}

// ── Carry reconstruction (shared by expireCarriedLeave + the read-only breakdown view) ─────────────
/**
 * Pure reconstruction of the carried-forward ANNUAL quantity for one leave year, derived ENTIRELY from
 * the flat signed ledger — no tags, no new schema (ADR-0038). Inputs:
 *  - priorYearEndBalance — the signed ledger balance immediately before the year's Jan-1 open.
 *  - carryMax            — the policy's carryForwardMax cap.
 *  - debitsInWindow      — total ANNUAL days TAKEN inside [yearStart, expiryDate] (a positive number).
 *  - currentBalance      — the signed ledger balance as at the point being evaluated.
 * Returns:
 *  - carried          = min(max(priorYearEndBalance, 0), carryMax)  — what openLeaveYear posted at open.
 *  - unconsumedCarry  = max(0, round2(carried − debitsInWindow))     — carry still un-eaten in the window.
 *  - forfeitable      = round2(min(unconsumedCarry, max(0, currentBalance))) — never taxes fresh
 *    entitlement, never double-forfeits already-taken days (the WEAKER, balance-based forfeit rule).
 * This is the single source of truth for both the cron sweep and the read; keeping the arithmetic here
 * guarantees the breakdown can never diverge from what expireCarriedLeave actually forfeits.
 */
export function reconstructCarry(p: {
  priorYearEndBalance: number;
  carryMax: number;
  /** 7cd914b1 — the percentage rule, when the type carries by percentage rather than a flat cap. Absent ⇒
   *  the cap alone decides, which is every pre-7cd914b1 caller and every pre-7cd914b1 leave year. */
  carryPercent?: number | null;
  debitsInWindow: number;
  currentBalance: number;
}): { carried: number; unconsumedCarry: number; forfeitable: number } {
  // Shared with openLeaveYear through carryAllowanceFrom: this reconstruction exists to say what the
  // engine POSTED, so it must not be a second opinion about it.
  const carried = carryAllowanceFrom({
    balance: p.priorYearEndBalance,
    carryMax: p.carryMax,
    carryPercent: p.carryPercent,
  });
  const unconsumedCarry = Math.max(0, round2(carried - p.debitsInWindow));
  const forfeitable = round2(Math.min(unconsumedCarry, Math.max(0, p.currentBalance)));
  return { carried, unconsumedCarry, forfeitable };
}

/**
 * Carry-forward-report feature — the per-employment carry/expiry/forfeit computation shared by
 * `leaveEntitlementBreakdown` (core/read.ts) and the new `carryForwardReport` (core/analytics.ts).
 * Extracted verbatim from `leaveEntitlementBreakdown` so its output is byte-identical to before the
 * extraction (existing 363-line breakdown test suite is the regression gate — see ORDERED STEPS #2 in
 * the approved plan). Pure — no DB access; callers resolve the cycle start, the winning policy, and the
 * ledger aggregates (prior balance / debits-in-window / current balance) and pass them in here.
 *
 * `carryMax`/`expiry` should already be zeroed/nulled by the caller for non-ANNUAL types (only ANNUAL
 * carries — see openLeaveYear/expireCarriedLeave), so this helper does not re-check the leave-type code.
 */
export function resolveCarryBreakdown(p: {
  cycleStart: string;
  carryMax: number;
  /** 7cd914b1 — the percentage rule, resolved from the same winning policy as carryMax. */
  carryPercent?: number | null;
  /** {month, day} OFFSET, or null (never expires). Already resolved from the winning policy. */
  expiry: CarryExpiry | null;
  priorBalanceAtCycleStart: number;
  debitsInWindow: number;
  currentBalance: number;
  /** The date this reconstruction is evaluated as-at (drives whether the expiry has "passed"). */
  asOf: string;
}): {
  /** {cycleYear}-{expiry.month}-{expiry.day} (clamped to a real calendar day), or null. */
  carryForwardExpiryDate: string | null;
  /** min(max(priorBalance,0), carryMax) — what openLeaveYear posted at this cycle's open. */
  carried: number;
  /** Cap-excess forfeited AT OPEN: max(0, priorBalance − carried). */
  capExcess: number;
  /** How much of `carried` is still un-consumed as at `asOf` (0 once the expiry has passed). */
  unconsumedCarry: number;
  /** Realised expiry forfeit — 0 until the expiry date has arrived (≤ asOf), else the reconstructed
   *  forfeitable amount (min(unconsumedCarry, max(0, currentBalance))). */
  expiryForfeit: number;
  /** capExcess + expiryForfeit, rounded to 2dp. */
  forfeited: number;
} {
  const cycleYear = p.cycleStart.slice(0, 4);
  // 7cd914b1: `carryMax > 0` was the "does this type carry at all" test. A percentage-only type has no cap
  // and must still get an expiry date, or what it carried would never expire.
  const carryForwardExpiryDate =
    carryConfigured({ carryMax: p.carryMax, carryPercent: p.carryPercent }) && p.expiry
      ? `${cycleYear}-${String(p.expiry.month).padStart(2, '0')}-${String(
          Math.min(p.expiry.day, lastRealDayOfMonth(Number(cycleYear), p.expiry.month)),
        ).padStart(2, '0')}`
      : null;
  const { carried, unconsumedCarry: unconsumedRaw, forfeitable } = reconstructCarry({
    priorYearEndBalance: p.priorBalanceAtCycleStart,
    carryMax: p.carryMax,
    carryPercent: p.carryPercent,
    debitsInWindow: p.debitsInWindow,
    currentBalance: p.currentBalance,
  });
  const capExcess = Math.max(0, round2(Math.max(p.priorBalanceAtCycleStart, 0) - carried));
  const expiryPassed = carryForwardExpiryDate != null && carryForwardExpiryDate <= p.asOf;
  const expiryForfeit = expiryPassed ? forfeitable : 0;
  const forfeited = round2(capExcess + expiryForfeit);
  const unconsumedCarry = expiryPassed ? 0 : unconsumedRaw;
  return { carryForwardExpiryDate, carried, capExcess, unconsumedCarry, expiryForfeit, forfeited };
}

// ── Carry-forward expiry / auto-forfeit (ADR-0038 carry-forward enhancement) ───────────────────────
/**
 * Forfeit the still-unused carried-forward ANNUAL days whose configured expiry date has arrived.
 *
 * Design rationale (the panel-refined model — read before changing):
 *  - "Maximum Carry Forward Days" already exists: openLeaveYear (and the earned path) cap the carry at
 *    `carryForwardMax` at year-open and forfeit the excess. This function adds the SECOND, later forfeit
 *    of whatever survived the cap but stayed UNUSED past the policy's expiry date.
 *  - Expiry is configured as a month+day OFFSET on the policy JSONB (carryForwardExpiryMonth/Day), not a
 *    hardcoded date — so it holds for any leave-year start. The carry posted at year-open Y expires on
 *    {Y}-{month}-{day} (e.g. carry into 2026 expires 2026-03-31).
 *  - NO new schema / enum value / tagged "carry lot" row. The carried days stay folded into the plain
 *    `accrual` row that openLeaveYear already posts, so read aggregates (accrued/taken) and the earned
 *    path's `already`-sum are untouched. We RECONSTRUCT the carried quantity the same way openLeaveYear
 *    computed it: carriedAmount = min(max(priorYearEndBalance, 0), carryForwardMax).
 *  - WEAKER (correct) forfeit rule — NO consumption-ordering claim: there is no debit→accrual tag in the
 *    flat signed ledger, so we cannot say "the carry was consumed first/last". We forfeit only what is
 *    *still in the balance*: forfeit = min(unconsumedCarry, max(0, currentBalance)). This never taxes the
 *    fresh entitlement and never double-forfeits already-taken days.
 *  - Back-compat: only carry whose origin year-open is on/after the policy's validFrom year is swept;
 *    the reconstruction window is bounded to [yearStart, expiryDate] of the cycle being expired, so prior
 *    years are not retroactively swept. No backfill of legacy carry.
 *
 * Idempotency: the forfeit `adjustment` is dated at the YEAR-QUALIFIED expiry date of the cycle being
 * swept (not just month/day) so consecutive years (each ending e.g. 03-31) forfeit independently. We
 * compute the intended forfeit first and only treat an existing adjustment at that exact date as the
 * prior sweep when there would otherwise be something to forfeit — so a manual unrelated adjustment on
 * the same date does not suppress the real sweep.
 *
 * SYSTEM context (cron path): the negative-adjustment ledger inserts follow the deliberate-skip
 * convention in openLeaveYear/accrueEarnedLeave (ledger rows are the per-item audit). One summary
 * DomainEvent is appended below.
 */
export async function expireCarriedLeave(ctx: SessionContext, p: { today: string }, run?: LeaveCohortStepRun) {
  p = { ...p };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  const batch = run?.employmentIds?.slice();
  return withLeaveTx(ctx, run?.tx, async (tx) => {
    await lockLeaveCohortDependenciesTx(tx, ctx, batch ? { employmentIds: batch } : {});
    const todayYear = Number(p.today.slice(0, 4));
    const annualTypes = await tx
      // 9816a5ad step 2: the type's own carry-forward rules drive both the sweepable-year boundary and the
      // per-year expiry decision below.
      .select({ id: leaveType.id, code: leaveType.code, ...leaveTypeRuleColumns })
      .from(leaveType)
      .where(and(eq(leaveType.code, 'ANNUAL'), isNull(leaveType.archivedAt)));
    if (annualTypes.length === 0) return { swept: 0, forfeited: 0 };
    const typeIds = annualTypes.map((t) => t.id);

    const emps = await tx
      .select({
        employmentId: employment.id,
        hiredOn: employment.hiredOn,
        gradeId: employment.gradeId,
        companyId: employment.companyId,
        terminatedOn: employment.terminatedOn,
      })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(and(lte(employment.hiredOn, p.today), or(isNull(employment.terminatedOn), gte(employment.terminatedOn, `${todayYear}-01-01`)),
        batch ? (batch.length ? inArray(employment.id, batch) : sql`false`) : undefined));
    if (emps.length === 0) return { swept: 0, forfeited: 0 };
    const empIds = emps.map((e) => e.employmentId);

    // HOW FAR BACK MAY THIS SWEEP REACH — the back-compat boundary, and the "is anything configured at
    // all" gate rolled into one.
    //
    // ⚠️ THIS IS A WRITER, NOT A READER, and an early return here means the sweep SILENTLY STOPS SWEEPING:
    // days that should have expired sit in balances forever, with no error and no log line. Release two
    // added the entitlement_template limb beside the two leave_policy ones for exactly that reason;
    // release three removed the leave_policy ones with the table, leaving the template version as the only
    // boundary candidate there is.
    const earliestTemplate = await earliestTemplateYear(tx, typeIds);
    if (earliestTemplate == null) return { swept: 0, forfeited: 0 };

    // 9816a5ad step 2: the carry expiry lives on the leave TYPE. Routed through the same overlay the sweep
    // itself uses, so the boundary and the per-year decision can never disagree about whether an expiry
    // exists. Whether it actually applies is still decided per swept year by `pol?.carryExpiry` inside the
    // loop, so this only widens the window the loop is allowed to look at, never what it forfeits. A
    // template adds no second carry definition (see db/schema.ts's entitlement_template note), so the type
    // is the only thing to ask.
    // a32e894e Stage 2 — a confirmed type may carry an expiry on its TABLES while its own carry has none, so the
    // switch widens the window too. Whether anything is due is still decided per swept year below.
    const typeCarriesExpiry = (t: (typeof annualTypes)[number]): boolean =>
      applyLeaveTypeRules({ days: 0, carryMax: 0 }, t)?.carryExpiry != null || t.carryByTableFromYear != null;
    if (!annualTypes.some(typeCarriesExpiry)) return { swept: 0, forfeited: 0 };
    const earliestYear = earliestTemplate;

    // ADR-0069: skip (employment, ANNUAL type) pairs with an ACTIVE frozen encashment snapshot.
    const frozenSet = await frozenSnapshotKeySet(tx, empIds, typeIds);

    // 6e9a126e — ONE template resolver PER SWEPT LEAVE YEAR, memoised. The sweep walks
    // employments x types x years, and the year is the only axis the resolution depends on: which template
    // version and which eligibility rule were in force at `${y}-01-01`, and which department / position the
    // employee held THEN. Building it inside the innermost loop would rebuild it per employee; hoisting it
    // out of the year loop would answer every closed year with the current year's configuration, which is
    // precisely the capability this item was told to keep. A tenant with no templates pays one indexed
    // query per year and gets the `isEmpty` short-circuit.
    // 7ee0135e revision 3 — so is the table in force that day before a leave benefit date; the dates are read once.
    const benefitDates = await leaveBenefitDatesByEmploymentTx(tx, empIds);
    const templateByYear = new Map<string, Awaited<ReturnType<typeof buildTemplateEntitlementResolver>>>();
    const templatesAt = async (yearOpen: string) => {
      const hit = templateByYear.get(yearOpen);
      if (hit) return hit;
      const built = await buildTemplateEntitlementResolver(tx, {
        employmentIds: empIds,
        leaveTypeIds: typeIds,
        asOf: yearOpen,
        benefitDates,
      });
      templateByYear.set(yearOpen, built);
      return built;
    };

    let swept = 0;
    let forfeitedTotal = 0;
    for (const e of emps) {
      for (const t of annualTypes) {
        if (frozenSet.has(`${e.employmentId}|${t.id}`)) continue; // ADR-0069: balance frozen for encashment
        // Sweep each candidate leave year Y from the back-compat boundary up to today whose expiry date has
        // arrived. Each year is independently reconstructed + idempotent on its own year-qualified date.
        for (let y = earliestYear; y <= todayYear; y++) {
          const yearStart = `${y}-01-01`;
          // Leave Entitlement Rules Engine: service length AS OF THIS SWEPT YEAR's open (not today) — a
          // band-vs-flat winner flip is only reachable when the employee's service band differed at that
          // year's open, so this must be computed per-y inside the loop, not hoisted.
          // 9816a5ad step 2: carry cap, enable flag and expiry all come from the leave TYPE now.
          // 6e9a126e: the ENTITLEMENT TEMPLATE version in force at THAT year's open, resolved with that
          // year's eligibility (department / position / employment type as at then, not today's) —
          // `templatesAt` above is memoised per swept year for exactly that reason. It is laid under the
          // type's rules through the same one composition every engine uses.
          // a32e894e Stage 2 — the carry that year's opening posted: the table's once HR confirmed the type for it.
          const sweptBand = (await templatesAt(yearStart)).bandFor(e.employmentId, t.id, serviceYearsAt(e.hiredOn, yearStart));
          const pol = carryPolicyForOpening(applyLeaveTypeRules(policyFromTemplateBand(sweptBand), t), sweptBand, t, yearStart);
          // Carry-forward enhancement: a policy whose carry rule is explicitly disabled never carries
          // anything (openLeaveYear forfeits the whole prior balance at open), so there is nothing for
          // the later expiry sweep to forfeit — skip even if a stale expiry offset is still populated.
          if (!carryEnabled(pol)) continue;
          const expiry = pol?.carryExpiry ?? null;
          if (!expiry) continue;
          // R4 Build #1 crash fix: clamp the offset `day` to the real last day of `expiry.month` in THIS
          // leave-year so the emitted date is always a real calendar day. This covers months-mode (day=31
          // sentinel ⇒ the month's true last day), a date-mode 29-Feb in a common year (⇒ 28 Feb), and any
          // legacy garbage that survives `parseCarryExpiry`. Without it, an impossible date (e.g. 2027-02-29)
          // would insert into a `date` column and abort the whole tenant sweep.
          const dd = Math.min(expiry.day, lastRealDayOfMonth(y, expiry.month));
          const expiryDate = `${y}-${String(expiry.month).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          if (expiryDate > p.today) continue; // not yet due
          // Only sweep a year whose leave-year was actually OPENED: openLeaveYear posts the year's grant
          // as an accrual row (its own open-marker). Without that marker no carry was ever posted for this
          // year, so there is nothing to expire (back-compat: a year never run is never retroactively
          // swept).
          //
          // ⚠️ r193 — THIS WAS `effectiveOn = yearStart` AND IT WAS A SECOND, SILENT LANDMINE. The plan for
          // this round named the idempotency guard in openLeaveYear and missed this one, which keys on the
          // SAME row. Once a grant can land on the table's start date or the employee's join date instead
          // of 1 January, a marker looking for a 1-January row finds nothing — and this sweep would have
          // stopped expiring carried leave for exactly the tenants the round unblocks, with no error and
          // no log line (the comment above says so: an early return here means days sit in balances
          // forever). Shared predicate, so the two engines cannot drift apart again.
          const [openMarker] = await tx
            .select({ n: sql<string>`count(*)` })
            .from(leaveLedger)
            .where(
              and(
                eq(leaveLedger.employmentId, e.employmentId),
                eq(leaveLedger.leaveTypeId, t.id),
                yearOpenMarkerCond(yearStart, `${y}-12-31`),
              ),
            );
          if (Number(openMarker?.n ?? 0) === 0) continue;
          // The carried amount openLeaveYear posted at this year-open: prior-year-end balance, capped.
          // 7cd914b1: `carryMax <= 0` was the "nothing could have carried" short-circuit. A percentage-only
          // type has no cap and DOES carry, so the question is now whether carry is configured at all —
          // otherwise the sweep would skip exactly the types this item introduced and their carry would
          // never expire.
          const carryMax = pol!.carryMax;
          const carryPercent = pol!.carryPercent ?? null;
          if (!carryConfigured({ carryMax, carryPercent })) continue; // nothing could have carried
          const [priorRow] = await tx
            .select({ bal: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
            .from(leaveLedger)
            .where(and(eq(leaveLedger.employmentId, e.employmentId), eq(leaveLedger.leaveTypeId, t.id), lt(leaveLedger.effectiveOn, yearStart)));
          const priorYearEndBalance = Number(priorRow?.bal ?? 0);
          if (carryAllowanceFrom({ balance: priorYearEndBalance, carryMax, carryPercent }) <= 0) continue;
          // Annual debits inside [yearStart, expiryDate] reduce the still-unconsumed carry. (Weaker rule:
          // no ordering claim — just "how much of the window's leave could have eaten the carry".)
          const [debitRow] = await tx
            .select({ taken: sql<string>`coalesce(-sum(${leaveLedger.days}), 0)` })
            .from(leaveLedger)
            .where(
              and(
                eq(leaveLedger.employmentId, e.employmentId),
                eq(leaveLedger.leaveTypeId, t.id),
                eq(leaveLedger.entryType, 'debit'),
                gte(leaveLedger.effectiveOn, yearStart),
                lte(leaveLedger.effectiveOn, expiryDate),
              ),
            );
          const debitsInWindow = Number(debitRow?.taken ?? 0);
          // Cap at what is actually still in the balance now — never tax fresh entitlement / re-forfeit.
          const currentBalance = await leaveBalance(tx, e.employmentId, t.id);
          const { unconsumedCarry, forfeitable: forfeit } = reconstructCarry({
            priorYearEndBalance,
            carryMax,
            carryPercent,
            debitsInWindow,
            currentBalance,
          });
          if (unconsumedCarry <= 0) continue;
          if (forfeit <= 0) continue;
          // Idempotency (year-qualified): if a forfeit adjustment of this magnitude already sits at exactly
          // this expiry date, this year was already swept — skip. A manual unrelated adjustment of a
          // DIFFERENT amount does not match, so the real sweep still fires.
          const priorSweeps = await tx
            .select({ days: leaveLedger.days })
            .from(leaveLedger)
            .where(
              and(
                eq(leaveLedger.employmentId, e.employmentId),
                eq(leaveLedger.leaveTypeId, t.id),
                eq(leaveLedger.entryType, 'adjustment'),
                eq(leaveLedger.effectiveOn, expiryDate),
              ),
            );
          if (priorSweeps.some((r) => Number(r.days) === -forfeit)) continue;
          await tx.insert(leaveLedger).values({
            tenantId: ctx.tenantId,
            employmentId: e.employmentId,
            leaveTypeId: t.id,
            entryType: 'adjustment',
            days: (-forfeit).toFixed(2),
            effectiveOn: expiryDate,
            reason: CARRY_FORFEIT_REASON_EXPIRY,
          });
          swept += 1;
          forfeitedTotal = Math.round((forfeitedTotal + forfeit) * 100) / 100;
        }
      }
    }

    // One summary event; the ledger rows are the per-item audit (deliberate substrate skip, as
    // openLeaveYear / accrueEarnedLeave).
    const payload = { today: p.today, swept, forfeited: forfeitedTotal };
    if (run) run.onSummary(payload);
    else await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-year',
      aggregateId: ctx.tenantId,
      eventType: 'leave.carry-forward.swept',
      actor: actorOf(ctx),
      payload,
    });
    return { swept, forfeited: forfeitedTotal };
  });
}

/** Pending decisions the actual current-step writer allows, for an already authorized team subset. */
export function actionableLeaveRequests(ctx:SessionContext,{employmentIds,requestIds}:{employmentIds:string[];requestIds?:readonly string[]}){
  if(requestIds&&requestIds.length>1000)throw Error('Too many leave decision candidates');
  return withTenant(ctx,async tx=>{
    if(!employmentIds.length||requestIds?.length===0)return [];
    const requests=await tx.select({request:leaveRequest,leaveTypeName:leaveType.name}).from(leaveRequest)
      .innerJoin(leaveType,eq(leaveType.id,leaveRequest.leaveTypeId)).where(and(inArray(leaveRequest.employmentId,[...new Set(employmentIds)]),eq(leaveRequest.status,'pending'),requestIds?inArray(leaveRequest.id,[...new Set(requestIds)]):undefined))
      .orderBy(asc(leaveRequest.createdAt),asc(leaveRequest.id));
    if(!requests.length)return [];
    const ids=requests.map(r=>r.request.id);
    const [steps,dates]=await Promise.all([
      tx.select().from(leaveApprovalStep).where(inArray(leaveApprovalStep.leaveRequestId,ids)).orderBy(asc(leaveApprovalStep.stepIndex)),
      tx.select({id:leaveRequestDate.id,requestId:leaveRequestDate.leaveRequestId,date:leaveRequestDate.leaveDate,
        days:leaveRequestDate.days,status:leaveRequestDate.status}).from(leaveRequestDate).where(inArray(leaveRequestDate.leaveRequestId,ids)),
    ]);
    const standing=await adminStandingsTx(tx,ctx,requests.map(r=>r.request.employmentId)),result=[];
    for(const {request:req,leaveTypeName} of requests){
      const chain=steps.filter(s=>s.leaveRequestId===req.id),open=openLeaveSteps(chain);
      if(chain.length&&!open.length)continue;
      if(!await waitsForCallerTx(tx,ctx,open,{employmentId:req.employmentId,label:'leave request',taskType:'leave.application',standing:standing(req.employmentId)}))continue;
      const requestedDates=dates.filter(d=>d.requestId===req.id);
      result.push({requestId:req.id,employmentId:req.employmentId,leaveTypeId:req.leaveTypeId,leaveType:leaveTypeName,startDate:req.startDate,
        endDate:req.endDate,days:Number(req.days),appliedAt:req.createdAt,
        dateDecisionRequired:requestedDates.length>0,dates:requestedDates.map(d=>({id:d.id,date:d.date,days:Number(d.days),status:d.status}))});
    }
    return result;
  });
}


/** Period and upcoming leave use the owner's deductible-day/session weights and recorded per-date truth. */
export function myTeamLeaveProjection(ctx:SessionContext,p:{employmentIds:string[];from:string;to:string;today:string}){
 return withTenant(ctx,tx=>leaveProjectionTx(tx,p));
}

/** d5444f97 (owner decision D1) — whether an application's days are paid where it says so by itself, whatever its leave type says
 *  now: paid without a balance, or every day of a No Balance type unpaid. Null for every other one. */
function recordedAsPaid(req:{days:string;unpaidDays:string|null},type:{entitlementType:string}):boolean|null{
 if(leaveRecordedPaidWithoutBalance(req.unpaidDays))return true;
 return leaveTypeHasNoBalance(type)&&Number(req.unpaidDays??0)>=Number(req.days)?false:null;
}

async function leaveProjectionTx(tx:Tx,p:{employmentIds:string[];from:string;to:string;today:string;purpose?:'allowance'}){
  if(!p.employmentIds.length)return [];
  const requests=await tx.select({request:leaveRequest,type:leaveType}).from(leaveRequest)
   .innerJoin(leaveType,eq(leaveType.id,leaveRequest.leaveTypeId))
   .where(and(inArray(leaveRequest.employmentId,p.employmentIds),inArray(leaveRequest.status,['approved','pending']),
    p.purpose==='allowance'?and(lte(leaveRequest.startDate,p.to),gte(leaveRequest.endDate,p.from)):or(eq(leaveRequest.status,'pending'),and(lte(leaveRequest.startDate,p.to),gte(leaveRequest.endDate,p.from)),gte(leaveRequest.endDate,p.today))))
   .orderBy(asc(leaveRequest.startDate),...(p.purpose==='allowance'?[asc(leaveRequest.id)]:[]));
  const ids=requests.map(r=>r.request.id);
  const dates=ids.length ? await tx.select().from(leaveRequestDate).where(inArray(leaveRequestDate.leaveRequestId,ids)).orderBy(...(p.purpose==='allowance'?[asc(leaveRequestDate.leaveDate),asc(leaveRequestDate.id)]:[])) : [];
  const storedOf=new Map<string,typeof dates>(),requestsOf=new Map<string,typeof requests>();
  for(const date of dates){const stored=storedOf.get(date.leaveRequestId);if(stored)stored.push(date);else storedOf.set(date.leaveRequestId,[date]);}
  for(const row of requests){const own=requestsOf.get(row.request.employmentId);if(own)own.push(row);else requestsOf.set(row.request.employmentId,[row]);}
  const result=[];
  for(const [employmentId,own] of requestsOf){
   const from=p.purpose==='allowance'?p.from:own.reduce((a,r)=>r.request.startDate<a?r.request.startDate:a,own[0].request.startDate);
   const to=p.purpose==='allowance'?p.to:own.reduce((a,r)=>r.request.endDate>a?r.request.endDate:a,own[0].request.endDate);
   // Only the team view places an old request on today's calendar. A recorded measurement never does (legacyDates below), so it
   // reads neither, whatever the number of employees (9f9e4adb).
   const calendar=p.purpose==='allowance'?null:{sched:await resolveSchedule(tx,employmentId),hols:await resolveHolidaySet(tx,employmentId,from,to)};
   for(const {request:req,type} of own){
    const stored=storedOf.get(req.id)??[];
    const inclusion=normalizeDayTypeInclusion(type.dayTypeInclusion);
    const session=req.durationType==='half_day_am' ? 'AM' as const : req.durationType==='half_day_pm' ? 'PM' as const : req.durationType==='hourly' ? 'hourly' as const : 'full_day' as const;
    // b19e17cd — a half day on the first or last date: that date weighs 0.5 (edgeAwareDayWeight) and carries its
    // own session (first → PM, the afternoon off; last → AM, the morning off). Every other date is the request's.
    const halves=session==='full_day'?leaveHalfDayEdgeDays(req):[];
    const halfOn=(date:string)=>halves.find(half=>half.date===date);
    const atEdge=(date:string):{session?:'AM'|'PM'}=>{const half=halfOn(date);return half?{session:half.edge==='first'?'PM':'AM'}:{};};
    type ProjectedDate={date:string;days:number;status:'approved'|'pending';session?:'AM'|'PM';measurementUnknown?:true};
    const legacyDates=():ProjectedDate[]=>{
      // c3d7050f — `sched` is shared by every request of this employee; each request weighs under its own stamped rule.
      if(calendar){const {sched,hols}=calendar,ownSched=scheduleForRequest(sched,req);return eachDate(req.startDate,req.endDate).filter(date=>isDeductibleDay(date,ownSched,hols,inclusion)).map(date=>({date,days:session==='full_day'?edgeAwareDayWeight(date,req,undefined,ownSched,hols,inclusion):Number(req.days),status:req.status as 'approved'|'pending',...atEdge(date)}));}
      // A financial reader cannot redistribute an old approval using today's company/calendar.
      // One known date or a full one-day-per-calendar-date amount has a recoverable allocation.
      // Otherwise keep each affected date explicitly Unknown rather than inventing charge dates.
      // b19e17cd — a request with edge halves is "full" when it charged one day per calendar date less each half.
      const span=(Date.parse(req.endDate+'T00:00:00Z')-Date.parse(req.startDate+'T00:00:00Z'))/86400000+1;
      const amount=Number(req.days),single=span===1&&amount>0&&amount<=1,full=session==='full_day'&&amount===span-0.5*halves.length;
      return eachDate(req.startDate<p.from?p.from:req.startDate,req.endDate>p.to?p.to:req.endDate).map(date=>({date,days:single?amount:full?(halfOn(date)?0.5:1):0,status:req.status as 'approved'|'pending',...atEdge(date),...(!single&&!full?{measurementUnknown:true as const}:{})}));
    };
    const projected:ProjectedDate[]=stored.length ? stored.filter(d=>d.status==='approved'||d.status==='pending')
      .map(d=>({date:d.leaveDate,days:Number(d.days),status:d.status as 'approved'|'pending',...atEdge(d.leaveDate)})) : legacyDates();
    result.push({requestId:req.id,employmentId,leaveTypeId:type.id,code:type.code,name:type.name,color:type.color,
      session,fromTime:req.fromTime,toTime:req.toTime,dates:projected,...(p.purpose==='allowance'?{paid:recordedAsPaid(req,type)??((type.paid||leaveTypeHasNoBalance(type))&&Number(req.unpaidDays??0)>0?null:!type.paid||req.allowanceEligible===false?false:true),hours:req.hours==null?null:Number(req.hours),projectionSource:stored.length?'recorded-approved-dates':'recorded-legacy-approved-amount'}:{})});
   }
  }
  return result;
}


/** Canonical approved leave measurements for Attendance. Counts remain known when overlapping legacy
 * approvals cannot supply an unambiguous duration. No request span is counted by the consumer. */
export type ApprovedAllowanceLeavePiece={typeId:string;paid:boolean|null;days:number;requestIds:string[];session:'AM'|'PM'|'hourly'|'full_day';minutes:number|null;from?:string|null;to?:string|null};
export async function approvedLeaveMeasurementsTx(tx:Tx,p:{employmentIds:string[];from:string;to:string;today:string;positions?:boolean}) {
 const projected=await leaveProjectionTx(tx,{...p,purpose:'allowance'});
 type Piece={typeId:string;paid:boolean|null;days:number;requestId:string;session:'AM'|'PM'|'hourly'|'full_day';minutes:number|null;from:string|null;to:string|null;source:string;unknown:boolean};
 const hourlyMinutes=(req:typeof projected[number]):number|null=>{
  const clock=(value:string)=>{const match=/^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);return match?Number(match[1])*3600+Number(match[2])*60+Number(match[3]??0):null;};
  if(req.fromTime&&req.toTime){const from=clock(req.fromTime),to=clock(req.toTime);return from!=null&&to!=null&&to>from?(to-from)/60:null;}
  return req.hours!=null&&Number.isFinite(req.hours)&&req.hours>0?Math.round(req.hours*6000)/100:null;
 };
 const raw=new Map<string,Piece[]>();
 for(const req of projected)for(const day of req.dates){
  const unknown='measurementUnknown' in day&&day.measurementUnknown===true;
  if(day.status!=='approved'||day.date<p.from||day.date>p.to||day.date>p.today||!unknown&&day.days<=0)continue;
  const key=req.employmentId+':'+day.date;
  const pieces=raw.get(key)??[];pieces.push({typeId:req.leaveTypeId,paid:req.paid===undefined?null:req.paid,days:day.days,requestId:req.requestId,session:day.session??req.session,minutes:req.session==='hourly'?hourlyMinutes(req):null,from:req.fromTime,to:req.toTime,source:req.projectionSource??'recorded-legacy-approved-amount',unknown});raw.set(key,pieces);
 }
 const out=new Map<string,{types:string[];unknownTypes:string[];leave:ApprovedAllowanceLeavePiece[]|null;source:string}>();
 for(const [key,pieces]of raw){
  const sameSlot=new Map<string,Piece>();
  for(const piece of pieces){const slot=JSON.stringify([piece.typeId,piece.session,piece.from,piece.to]);const prior=sameSlot.get(slot);sameSlot.set(slot,!prior?piece:{...(piece.days>prior.days?piece:prior),paid:prior.paid===piece.paid?piece.paid:null});}
  const unique=[...sameSlot.values()];
  const overlap=(a:Piece,b:Piece)=>{
   if(a.session==='full_day'||b.session==='full_day')return true;
   if(a.session!=='hourly'&&b.session!=='hourly')return a.session===b.session;
   if(a.session==='hourly'&&b.session==='hourly'&&a.from&&a.to&&b.from&&b.to)return a.from<b.to&&b.from<a.to;
   return true; // A legacy hourly/half-day mix has no frozen common working-time basis.
  };
  let ambiguous=pieces.some(piece=>piece.unknown);
  for(let i=0;i<unique.length;i++)for(let j=i+1;j<unique.length;j++)if(overlap(unique[i],unique[j]))ambiguous=true;
  const total=unique.reduce((sum,p)=>sum+Math.round(p.days*100),0);
  if(total>100)ambiguous=true;
  const leave=ambiguous?null:unique.map(piece=>({typeId:piece.typeId,paid:piece.paid,days:piece.days,session:piece.session,minutes:piece.minutes,...(p.positions?{from:piece.from,to:piece.to}:{}),requestIds:pieces.filter(p=>p.typeId===piece.typeId&&p.session===piece.session&&p.from===piece.from&&p.to===piece.to).map(p=>p.requestId).sort()}));
  out.set(key,{types:[...new Set(pieces.filter(piece=>!piece.unknown).map(piece=>piece.typeId))].sort(),unknownTypes:[...new Set(pieces.filter(piece=>piece.unknown).map(piece=>piece.typeId))].sort(),leave,source:pieces.some(piece=>piece.unknown)?'legacy-approved-date-allocation-unknown':ambiguous?'approved-leave-overlap-duration-unknown':unique.map(piece=>piece.source).sort().join(';')});
 }
 return out;
}

/** Company-country scoped leave type references; current permissions still apply inside this owner. */
export async function allowanceLeaveTypesTx(tx:Tx,companyId:string,includeArchived=false) {
 const [co]=await tx.select({country:company.country}).from(company).where(eq(company.id,companyId)).limit(1);
 if(!co)return [];
 return tx.select({id:leaveType.id,label:leaveType.name,archivedAt:leaveType.archivedAt,country:leaveType.country}).from(leaveType).where(and(eq(leaveType.country,co.country),includeArchived?undefined:isNull(leaveType.archivedAt))).orderBy(asc(leaveType.name),asc(leaveType.id));
}


/** Bounded metadata-only chooser. At most1000 visible request nominations are examined and at most100
 * assigned choices returned. An unknown scan remainder REFUSES; only an additional permitted task
 * marks a truncated result. No unassigned candidate count or existence escapes the owner. Names or private request
 * bodies do not establish assignment; the open native steps do, and the step named is the one the caller's decision closes.
 * Applicant labels are selected ONLY AFTER the same native assignment check as pendingLeaveTaskMetadata. */
export async function pendingLeaveDecisionChoiceMetadataTx(tx:Tx,ctx:SessionContext){
 await assertAssignedWorkPrincipalTx(tx,ctx);
 const nominations=await tx.select({id:leaveRequest.id,employmentId:leaveRequest.employmentId,personId:sql<string>`approval_subject.person_id`,createdAt:leaveRequest.createdAt})
  .from(leaveRequest).innerJoin(sql`LATERAL app.delegated_approval_subject(${leaveRequest.employmentId},'leave','leave.application') AS approval_subject`,sql`true`)
  .where(and(eq(leaveRequest.tenantId,ctx.tenantId),eq(leaveRequest.status,'pending'),sql`NOT app.is_self_person(approval_subject.person_id)`))
  .orderBy(desc(leaveRequest.createdAt),asc(leaveRequest.id)).limit(1001);
 const tasks:{leaveRequestId:string;currentStepId:string|null;stepIndex:number|null;applicantLabel:string|null;createdAt:Date}[]=[];if(nominations.length>1000)throw Error('Assigned choices unavailable');let truncated=false;
 const standing=await adminStandingsTx(tx,ctx,nominations.map(row=>row.employmentId));
 for(const row of nominations.slice(0,1000)){
  const steps=await tx.select(chainStepColumns).from(leaveApprovalStep).where(eq(leaveApprovalStep.leaveRequestId,row.id)).orderBy(asc(leaveApprovalStep.stepIndex),asc(leaveApprovalStep.id));
  if(steps.length&&!openLeaveSteps(steps).length)continue;
  let current:ChainStepRow|undefined;
  try{
   if(steps.length)[current]=await chooseOpenLeaveStepsTx(tx,ctx,{of:'application',requestId:row.id,steps,subjectEmploymentId:row.employmentId,label:'leave request',taskType:'leave.application',known:standing(row.employmentId)});
   else await assertCanDecide(tx,ctx,row.employmentId,'leave request',scopeOf('leave.application'),standing(row.employmentId));
  }catch(error){if(isLeaveDecisionRefusal(error))continue;throw error;}
  if(tasks.length>=100){truncated=true;break;}
  const [applicant]=await tx.execute<{name:string}>(sql`select employee as name from app.delegated_approval_subject(${row.employmentId}::uuid,'leave','leave.application')`);
  tasks.push({leaveRequestId:row.id,currentStepId:current?.id??null,stepIndex:current?.stepIndex??null,applicantLabel:applicant?.name??null,createdAt:row.createdAt});
 }
 return{tasks,truncated};
}

/** pendingLeaveTaskMetadata's candidate source, shared with the one-statement Home task read. Resolve each native
 * subject once per bounded batch, rather than once for every pending request. These are candidates only, except the
 * `outside` ones: requests that wait for the caller and whose employee they cannot see (10420). The database has decided
 * whose turn those are, and row security may hide their steps from this statement, so nothing is decided about them again.
 * A stand-in reads some requests without seeing the employee: one that waits for them in their own right is listed once,
 * as `outside` (removed from the others as one array: an anti-join would change the planner's row estimate for this
 * source, see 7280). They are addressed to the person, so a list's company filter does not apply to them. */
function pendingLeaveCandidateSource(ctx:SessionContext){
  return sql`(
   with outside_turn as materialized(select w.id,w.employment_id,w.created_at,w.person_id,w.employee,w.company_id from ${outsideLeaveWaitingSql('leave.application')} w),
   headers as materialized(select q.id,q.employment_id,q.created_at from public.leave_request q where q.tenant_id=${ctx.tenantId}::uuid and q.status='pending'
    and not(q.id=any((select coalesce(array_agg(own.id),'{}') from outside_turn own)::uuid[]))),
   distinct_subjects as(select distinct employment_id from headers),
   numbered_subjects as(select employment_id,(row_number()over(order by employment_id)-1)/1000 as bucket from distinct_subjects),
   subject_batches as(select array_agg(employment_id order by employment_id)as ids from numbered_subjects group by bucket),
   subject_rows as materialized(select r.* from subject_batches b cross join lateral app.delegated_approval_subjects(b.ids,'leave','leave.application')r)
   select h.id,h.employment_id,h.created_at,r.person_id,r.employee,r.company_id,false as outside from headers h join subject_rows r on r.employment_id=h.employment_id
   union all
   select w.id,w.employment_id,w.created_at,w.person_id,w.employee,w.company_id,true from outside_turn w
  ) as pending_leave`;
}

export function pendingLeaveTaskMetadata(ctx:SessionContext,companyIds?:string[]):Promise<AssignedApprovalMetadata[]>{
 return withTenant(ctx,async tx=>{
  await assertAssignedWorkPrincipalTx(tx,ctx);
  // Resolve each native subject once per bounded batch, rather than once for every
  // pending request. These are candidates only: all live open-step/alternate and
  // decision checks below remain unchanged, including when the queue exceeds1000.
  const source=pendingLeaveCandidateSource(ctx);
  const id=sql<string>`pending_leave.id`,createdAt=sql<Date>`pending_leave.created_at`.mapWith(leaveRequest.createdAt);
  const candidates=await tx.select({id,employmentId:sql<string>`pending_leave.employment_id`,personId:sql<string>`pending_leave.person_id`,employee:sql<string>`pending_leave.employee`,createdAt,
    outside:sql<boolean>`pending_leave.outside`}).from(source)
   .where(and(sql`NOT app.is_self_person(pending_leave.person_id)`,companyIds===undefined?undefined:sql`(pending_leave.outside or pending_leave.company_id=ANY(${uuidArrayParam(companyIds)}))`))
   .orderBy(desc(createdAt),asc(id));
  const result:AssignedApprovalMetadata[]=[];
  for(let offset=0;offset<candidates.length;offset+=1000){
   const batch=candidates.slice(offset,offset+1000);
   const steps=await tx.select({requestId:leaveApprovalStep.leaveRequestId,...chainStepColumns})
    .from(leaveApprovalStep).where(inArray(leaveApprovalStep.leaveRequestId,batch.map(row=>row.id))).orderBy(asc(leaveApprovalStep.stepIndex),asc(leaveApprovalStep.id));
   const chains=new Map<string,typeof steps>();for(const step of steps){const chain=chains.get(step.requestId)??[];chain.push(step);chains.set(step.requestId,chain);}
   // Review H4: a request with no step chain is decided by assertCanDecide, whose subject lookup is made here once
   // for the batch; its role rules then run without a statement per request. Everything else is unchanged.
   const subjects=await subjectPersonIdsTx(tx,batch.filter(row=>!row.outside&&!(chains.get(row.id)??[]).length).map(row=>row.employmentId));
   // The caller's standing for every employee of the batch, in one read as well.
   const standing=await adminStandingsTx(tx,ctx,batch.filter(row=>!row.outside).map(row=>row.employmentId));
   for(const {outside,...row} of batch){
    if(outside){result.push(row);continue;}
    const chain=chains.get(row.id)??[],open=openLeaveSteps(chain);if(chain.length&&!open.length)continue;
    if(!open.length){const byRole=decideByRoleForKnownSubject(ctx,subjects.get(row.employmentId),standing(row.employmentId));if(byRole==='refused')continue;if(byRole==='allowed'){result.push(row);continue;}}
    if(await waitsForCallerTx(tx,ctx,open,{employmentId:row.employmentId,label:'leave request',taskType:'leave.application',standing:standing(row.employmentId)}))result.push(row);
   }
  }
  return result;
 });
}


/** The subject facts every approver of a step starts from: assertCanDecide's self ban (`self`), whether the caller's HR
 * role counts for the subject's company (`administers`, core/approvals.ts) and assertCanDecide's whole answer for the
 * subject in this task's scope (`canDecide`). `lateral` reads them once per candidate, under `alias`. */
export type LeaveSubjectFacts={self:SQL;administers:AdministersSql;canDecide:SQL};
export function leaveSubjectFactsSql(ctx:SessionContext,alias:SQL,subject:SQL,company:SQL,taskType:SQL,caller?:TaskCallerSql):{lateral:SQL;facts:LeaveSubjectFacts}{
  const administers=administersCompanySql(ctx,company,caller),constant=typeof administers==='boolean';
  const inner:AdministersSql=constant?administers:sql`subject_self.administers`;
  return {facts:{self:sql`${alias}.self`,administers:constant?administers:sql`${alias}.administers`,canDecide:sql`${alias}.can_decide`},
    lateral:sql`(select subject_self.*,${canDecideSql(ctx,subject,inner,{module:'leave',taskType},sql`subject_self.self`,caller)} as can_decide
    from (select ${decideSelfSql(ctx,subject,administers,caller)} as self${constant?sql``:sql`,${administers} as administers`}) subject_self) ${alias}`};
}

/** assertCanDecideAsApprover for ONE approver of a step, as SQL text, in assertCanDecideLeaveStep's terms: 'allow' where
 * the gate returns, 'refuse' where it throws one of isLeaveDecisionRefusal's refusals, 'error' where it throws anything
 * else (an unknown kind, a named-person step naming nobody), and 'ambiguous' where the gate takes an unordered `limit 1`
 * among several rows (the head of one of several current assignments) and those rows'
 * decisions disagree. Every candidate row is decided; when all agree the answer is exact whichever row the owner's
 * `limit 1` returns. Same branches, same order, the caller's own session. The subject's self ban and assertCanDecide
 * answer come from leaveSubjectFactsSql, with whether an HR role given for named companies covers the subject; a group-wide
 * role, or none, selects its branches when the text is built. So each table appears once per section. */
export function leaveApproverDecisionSql(ctx:SessionContext,facts:LeaveSubjectFacts,subject:SQL,kind:SQL,approver:SQL,taskType:SQL,caller?:TaskCallerSql):SQL{
  // Both leave decision task types are the 'leave' module's (lib/delegation-scope.ts scopeOf).
  const person=ctx.personId??null,self=facts.self,administers=facts.administers;
  const personOf=(holder:SQL)=>isCallerOwnEmploymentSql(ctx,holder,caller);
  const grants=ctx.grants??[],payrollCompanies=grants.filter(g=>g.role==='payroll_partner'&&g.companyId!=null).map(g=>g.companyId as string);
  const payroll=grants.some(g=>g.role==='payroll_partner'&&g.companyId==null)?sql`true`:payrollCompanies.length
    ?sql`exists(select 1 from public.employment payroll_subject where payroll_subject.id=${subject} and payroll_subject.company_id::text=any(array[${sql.join(payrollCompanies.map(id=>sql`${id}::text`),sql`,`)}]::text[]))`:sql`false`;
  // assertIsHrAdmin: a non-admin is refused before the self ban.
  const hr=administers===false?sql`'refuse'`:sql`case when ${administers===true?sql``:sql`not ${administers} or `}${self} then 'refuse' else 'allow' end`;
  // The second to the fifth person above the employee: the gate's own text (./leave-superiors), read only in this branch.
  const higherSuperior=sql`case when ${higherSuperiorDecisionSql(ctx,subject,kind,taskType,caller)}='allow' then 'allow' else 'refuse' end`;
  // The head the owner's `limit 1` returns: the caller holding it allows; otherwise the head handover delegation, which
  // re-resolves the head inside its definer function and so does not depend on the row; otherwise a refusal.
  const head=(headKind:'department_head'|'business_unit_head')=>{
    const holder=headKind==='department_head'?sql`head_department.head_employment_id`:sql`head_unit.head_employment_id`;
    const delegated=person!=null?sql`coalesce(app.can_decide_via_delegation_from(app.subject_head(${subject},${headKind}::text),${subject},'leave',${taskType}::text),false)`:sql`false`;
    return sql`(select case when bool_and(subject_head.mine) then 'allow' when ${delegated} then 'allow'
      when coalesce(bool_or(subject_head.mine),false) then 'ambiguous' else 'refuse' end
     from (select (${holder} is not null and ${personOf(holder)}) as mine
      from public.assignment head_assignment join public.department head_department on head_department.id=head_assignment.department_id
      ${headKind==='business_unit_head'?sql`join public.business_unit head_unit on head_unit.id=head_department.business_unit_id`:sql``}
      where head_assignment.employment_id=${subject} and head_assignment.valid_to is null and head_assignment.superseded_at is null) subject_head)`;
  };
  // An admin clears every kind but a named step after its self ban (and after the named person); a non-admin reads on.
  const afterSelf=(rest:SQL)=>administers===true?sql`case when ${self} then 'refuse' else 'allow' end`
    :sql`case when ${self} then 'refuse' ${administers===false?sql``:sql`when ${administers} then 'allow' `}else ${rest} end`;
  return sql`case
    when ${kind}='direct_manager' then case when ${facts.canDecide} then 'allow' else 'refuse' end
    when ${isHigherSuperiorSql(kind)} then ${afterSelf(higherSuperior)}
    when ${kind} in ('hr_admin','hr_manager','custom_role') then ${hr}
    when ${kind}='payroll' then ${afterSelf(sql`case when ${payroll} then 'allow' else 'refuse' end`)}
    when ${kind}='specific_employee' then case when ${self} then 'refuse' when ${approver} is null then 'error'
     when ${personOf(approver)} then 'allow' when ${administers===true?sql`true`:administers===false?sql`false`:administers} then 'allow' else 'refuse' end
    when ${kind}='department_head' then ${afterSelf(head('department_head'))}
    when ${kind}='business_unit_head' then ${afterSelf(head('business_unit_head'))}
    else 'error' end`;
}

const levelKindsSql=(kinds:readonly string[])=>sql.raw(`array[${kinds.map(kind=>{if(!/^[a-z_]+$/.test(kind))throw new Error('Unexpected leave approver kind');return `'${kind}'`;}).join(',')}]::text[]`);
/** A step's stored alternates exactly as assertCanDecideLeaveStep reads them (sanitizeApprovalLevels over an array, none
 * otherwise), in order: a known dynamic kind as a bare string, or an object whose `kind` is a known kind, with the
 * employment id of a fixed kind (a level naming nobody is dropped; a dynamic kind's id is cleared). A fixed kind's id that
 * is trimmed exactly as sanitizeApprover trims it; trimmed text that is not plain UUID text (the gate would cast it in
 * PostgreSQL: another accepted spelling, or a cast error) is `unsupported`. */
/** String.prototype.trim's whitespace (WhiteSpace and LineTerminator: tab to carriage return, space, no-break space,
 * ogham space, en quad to hair space, line and paragraph separators, narrow no-break, medium mathematical and
 * ideographic spaces, and the byte order mark) at either end, as a PostgreSQL regular expression. */
const JS_TRIM_CLASS='[\\u0009-\\u000d\\u0020\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';
const JS_TRIM_PATTERN=`^${JS_TRIM_CLASS}+|${JS_TRIM_CLASS}+$`;
function leaveStepAlternatesSql(alternates:SQL):SQL{
  const known=levelKindsSql(LEVEL_KINDS),fixed=levelKindsSql(FIXED_LEVEL_KINDS);
  return sql`select entry.ord,entry.kind,case when entry.fixed and entry.named~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then entry.named::uuid end as employment_id,
     entry.fixed and not entry.named~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' as unsupported
    from (select raw.ord,raw.kind,raw.kind=any(${fixed}) as fixed,raw.shape,
      case when jsonb_typeof(raw.value->'employmentId')='string' then regexp_replace(raw.value->>'employmentId',${sql.raw(`'${JS_TRIM_PATTERN}'`)},'','g') end as named
     from (select item.ord,item.value,jsonb_typeof(item.value) as shape,
       case jsonb_typeof(item.value) when 'string' then item.value#>>'{}'
        when 'object' then case when jsonb_typeof(item.value->'kind')='string' then item.value->>'kind' end end as kind
      from jsonb_array_elements(case when jsonb_typeof(${alternates})='array' then ${alternates} else '[]'::jsonb end) with ordinality as item(value,ord)) raw
     where raw.kind=any(${known})) entry
    where not entry.fixed or (entry.shape='object' and entry.named is not null and entry.named<>'')`;
}
/** assertCanDecideLeaveStep for one step as SQL: its primary approver, then its alternates, tried in order. The
 * first approver that allows decides 'allow', a non-refusal error decides 'error' and refusals are skipped ('refuse' when
 * all refuse). An unsupported alternate reached first is 'defer'. An ambiguous approver (allow or refuse) is exact only
 * when every way it can resolve gives one answer, which is when the first later approver that does not refuse allows;
 * otherwise the step is 'defer'. A 'defer' or 'error' step is never answered here: the owner reads and decides (or
 * throws) itself. */
function oneLeaveStepDecisionSql(ctx:SessionContext,facts:LeaveSubjectFacts,subject:SQL,step:{kind:SQL;approver:SQL;alternates:SQL},taskType:SQL,caller?:TaskCallerSql):SQL{
  return sql`(select case
     when folded.ambiguous_ord is not null and (folded.definite_ord is null or folded.ambiguous_ord<folded.definite_ord)
      then case when folded.definite='allow' then 'allow' else 'defer' end
     when folded.definite='unsupported' then 'defer'
     else coalesce(folded.definite,'refuse') end
    from (with outcome as materialized (select approver.ord,case when approver.unsupported then 'unsupported'
       else ${leaveApproverDecisionSql(ctx,facts,subject,sql`approver.kind`,sql`approver.employment_id`,taskType,caller)} end as decision
      from (select 0::bigint as ord,${step.kind}::text as kind,${step.approver}::uuid as employment_id,false as unsupported
       union all ${leaveStepAlternatesSql(step.alternates)}) approver)
     select min(outcome.ord) filter(where outcome.decision in ('allow','error','unsupported')) as definite_ord,
      (array_agg(outcome.decision order by outcome.ord) filter(where outcome.decision in ('allow','error','unsupported')))[1] as definite,
      min(outcome.ord) filter(where outcome.decision='ambiguous') as ambiguous_ord
     from outcome) folded)`;
}
/** waitsForCallerTx for a request's OPEN steps as SQL. `open` is the from-item that yields them (app.leave_open_steps or
 * its twin for cancellations, migration 10920): 'allow' when one of them is the caller's to decide, 'refuse' when none
 * is, 'skip' when no step is open. When any of them is 'defer' or 'error' the whole answer is, and the owner decides. */
export function leaveStepDecisionSql(ctx:SessionContext,facts:LeaveSubjectFacts,subject:SQL,open:SQL,taskType:SQL,caller?:TaskCallerSql):SQL{
  // PostgreSQL plans a sub-select's column again for every place that names it. So the answers are collected once here, and
  // `outcome` above and `request_decision` below are materialized: one plan and one evaluation for each row.
  return sql`(select case when turns.decisions is null then 'skip' when 'error'=any(turns.decisions) then 'error' when 'defer'=any(turns.decisions) then 'defer'
     when 'allow'=any(turns.decisions) then 'allow' else 'refuse' end
    from (select array_agg(${oneLeaveStepDecisionSql(ctx,facts,subject,{kind:sql`open_step.approver_kind`,approver:sql`open_step.approver_employment_id`,
      alternates:sql`open_step.approver_alternates`},taskType,caller)}) as decisions from ${open} open_step) turns)`;
}

/** pendingLeaveTaskMetadata(ctx, companyIds) and pendingLeaveCancellationTaskMetadata(ctx, companyIds) in one sub-select
 * for the account task read (core/account-task-bundle.ts), each with the owner's own company filter: the leave owner's
 * candidates and the cancellation owner's unchanged header query (actionableLeaveCancellationIds decides the same
 * pending requests under the same RLS), each with its chain's open steps, decided by one leaveStepDecisionSql with the
 * candidate's own task type. A chain without a pending step is skipped; no chain is assertCanDecide in that task's
 * scope, as in the owners. jsonb {leave, cancellations}, each {defer, rows}: `rows` are the owner's result in its order;
 * `defer` is true when any of that owner's candidates is 'defer' or 'error', and then that owner itself runs (and
 * throws its own error). */
/** pendingLeaveDecisionTasksBundleSql's decided candidates: `from` text yielding decision_candidate (section, id,
 * employment_id, person_id, employee, created_at, task_type) and decided.decision. */
export function pendingLeaveDecisionCandidatesSql(tx:Tx,ctx:SessionContext,companyIds?:string[],caller?:TaskCallerSql):SQL{
  const candidate=sql`decision_candidate`,subject=sql`${candidate}.employment_id`;
  const {facts,lateral}=leaveSubjectFactsSql(ctx,sql`decision_subject`,subject,sql`${candidate}.company_id`,sql`${candidate}.task_type`,caller);
  const decision=sql`case
    when ${candidate}.outside then 'allow'
    when not ${candidate}.present then case when ${facts.canDecide} then 'allow' else 'refuse' end
    else ${leaveStepDecisionSql(ctx,facts,subject,sql`(select leave_turn.approver_kind,leave_turn.approver_employment_id,leave_turn.approver_alternates
       from app.leave_open_steps(${candidate}.id) leave_turn where ${candidate}.section='leave'
      union all select cancel_turn.approver_kind,cancel_turn.approver_employment_id,cancel_turn.approver_alternates
       from app.leave_cancellation_open_steps(${candidate}.id) cancel_turn where ${candidate}.section='cancellations')`,sql`${candidate}.task_type`,caller)} end`;
  return sql`from (select 'leave'::text as section,pending_leave.id,pending_leave.employment_id,pending_leave.company_id,pending_leave.person_id,pending_leave.employee,pending_leave.created_at,pending_leave.outside,
      'leave.application'::text as task_type,leave_chain.present
     from ${pendingLeaveCandidateSource(ctx)}
     cross join lateral (select exists(select 1 from public.leave_approval_step chain where chain.leave_request_id=pending_leave.id) as present) leave_chain
     where not app.is_self_person(pending_leave.person_id)
      ${companyIds===undefined?sql``:sql`and (pending_leave.outside or pending_leave.company_id=ANY(${uuidArrayParam(companyIds)}))`}
    union all
    select 'cancellations'::text,cancel_header.id,cancel_header.employment_id,cancel_header.company_id,cancel_header.person_id,cancel_header.employee,cancel_header.created_at,cancel_header.outside,
      'leave.cancellation'::text,cancel_chain.present
     from (${pendingLeaveCancellationHeadersQuery(tx,ctx,companyIds).getSQL()}) as cancel_header(id,employment_id,person_id,employee,created_at,outside,company_id)
     cross join lateral (select exists(select 1 from public.leave_cancellation_step chain where chain.cancellation_request_id=cancel_header.id) as present) cancel_chain
   ) ${candidate}
   cross join lateral ${lateral}
   cross join lateral (with request_decision as materialized (select ${decision} as decision) select request_decision.decision from request_decision) decided`;
}
export function pendingLeaveDecisionTasksBundleSql(tx:Tx,ctx:SessionContext,companyIds?:string[],caller?:TaskCallerSql):SQL{
  const candidate=sql`decision_candidate`;
  const owner=(section:'leave'|'cancellations')=>sql`jsonb_build_object('defer',coalesce(bool_or(decided.decision in ('defer','error')) filter(where ${candidate}.section=${section}),false),
    'rows',coalesce(jsonb_agg(jsonb_build_object('id',${candidate}.id,'employmentId',${candidate}.employment_id,'personId',${candidate}.person_id,
     'employee',${candidate}.employee,'createdAt',${candidate}.created_at) order by ${candidate}.created_at desc,${candidate}.id)
     filter(where ${candidate}.section=${section} and decided.decision='allow'),'[]'::jsonb))`;
  return sql`(select jsonb_build_object('leave',${owner('leave')},'cancellations',${owner('cancellations')})
   ${pendingLeaveDecisionCandidatesSql(tx,ctx,companyIds,caller)})`;
}
type BundleApprovalRow={id:string;employmentId:string;personId:string;employee:string|null;createdAt:string};
/** The leave (or cancellation) section's owner result, or null when the owner must run itself. */
export function pendingLeaveTasksFromBundle(value:unknown):AssignedApprovalMetadata[]|null{
  const section=value as {defer:boolean;rows:BundleApprovalRow[]};
  if(section.defer)return null;
  return section.rows.map(row=>({id:row.id,employmentId:row.employmentId,personId:row.personId,employee:row.employee,createdAt:new Date(row.createdAt)}));
}

/** The cancellation owner's candidates, with the `outside` ones of pendingLeaveCandidateSource's note. */
function pendingLeaveCancellationHeadersQuery(tx:Tx,ctx:SessionContext,companyIds?:string[]){
  const id=sql<string>`pending_cancellation.id`,createdAt=sql<Date>`pending_cancellation.created_at`.mapWith(leaveCancellationRequest.createdAt);
  return tx.select({id,employmentId:sql<string>`pending_cancellation.employment_id`,personId:sql<string>`pending_cancellation.person_id`,
   employee:sql<string>`pending_cancellation.employee`,createdAt,outside:sql<boolean>`pending_cancellation.outside`,companyId:sql<string>`pending_cancellation.company_id`}).from(sql`(
    select q.id,q.employment_id,q.created_at,approval_subject.person_id,approval_subject.employee,approval_subject.company_id,false as outside
     from public.leave_cancellation_request q
     inner join lateral app.delegated_approval_subject(q.employment_id,'leave','leave.cancellation') as approval_subject on true
     where q.tenant_id=${ctx.tenantId}::uuid and q.status='pending' and not app.is_self_person(approval_subject.person_id)
    union all
    select w.id,w.employment_id,w.created_at,w.person_id,w.employee,w.company_id,true from ${outsideLeaveWaitingSql('leave.cancellation')} w
   ) as pending_cancellation`)
   .where(companyIds===undefined?undefined:sql`(pending_cancellation.outside or pending_cancellation.company_id = ANY(${uuidArrayParam(companyIds)}))`)
   .orderBy(desc(createdAt),asc(id));
}

export function pendingLeaveCancellationCandidatesExistSql(tx:Tx,ctx:SessionContext,companyIds?:string[]){
  return sql<boolean>`exists (${pendingLeaveCancellationHeadersQuery(tx,ctx,companyIds).getSQL()})`;
}
export async function pendingLeaveCancellationTaskMetadata(ctx:SessionContext,companyIds?:string[]):Promise<AssignedApprovalMetadata[]>{
 const candidates=await withTenant(ctx,async tx=>{
  await assertAssignedWorkPrincipalTx(tx,ctx);
  return pendingLeaveCancellationHeadersQuery(tx,ctx,companyIds);
 });
 const allowed=new Set(await actionableLeaveCancellationIds(ctx,candidates.filter(row=>!row.outside).map(row=>row.id)));
 return candidates.filter(row=>row.outside||allowed.has(row.id)).map(({outside:_outside,companyId:_companyId,...row})=>row);
}


export function actionableLeaveCancellationIds(ctx:SessionContext,requestIds:readonly string[]){
 return withTenant(ctx,async tx=>{
  if(!requestIds.length)return [];
  await assertAssignedWorkPrincipalTx(tx,ctx);
  const result:string[]=[],ids=[...new Set(requestIds)];
  for(let offset=0;offset<ids.length;offset+=1000){
   const requests=await tx.select({id:leaveCancellationRequest.id,employmentId:leaveCancellationRequest.employmentId})
    .from(leaveCancellationRequest).where(and(inArray(leaveCancellationRequest.id,ids.slice(offset,offset+1000)),eq(leaveCancellationRequest.status,'pending')))
    .orderBy(leaveCancellationRequest.id);
   if(!requests.length)continue;
   const steps=await tx.select({id:leaveCancellationStep.id,cancellationRequestId:leaveCancellationStep.cancellationRequestId,stepIndex:leaveCancellationStep.stepIndex,status:leaveCancellationStep.status,approverKind:leaveCancellationStep.approverKind,approverEmploymentId:leaveCancellationStep.approverEmploymentId,approverAlternates:leaveCancellationStep.approverAlternates,levelIndex:leaveCancellationStep.levelIndex,openTogether:leaveCancellationStep.openTogether}).from(leaveCancellationStep).where(inArray(leaveCancellationStep.cancellationRequestId,requests.map(row=>row.id)))
    .orderBy(asc(leaveCancellationStep.stepIndex),asc(leaveCancellationStep.id));
   const standing=await adminStandingsTx(tx,ctx,requests.map(row=>row.employmentId));
   for(const row of requests){
    const chain=steps.filter(step=>step.cancellationRequestId===row.id),open=openLeaveSteps(chain);
    if(chain.length&&!open.length)continue;
    if(await waitsForCallerTx(tx,ctx,open,{employmentId:row.employmentId,label:'leave cancellation',taskType:'leave.cancellation',standing:standing(row.employmentId)}))result.push(row.id);
   }
  }
  return result.sort();
 });
}
