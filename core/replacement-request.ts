import {createHash} from 'node:crypto';
import {leaveCreditClaimReviewTx} from './toil';
/**
 * 296fc027 · THE EMPLOYEE REPLACEMENT-LEAVE REQUEST — submit, decide, and grant on approval.
 *
 * WHAT THIS ADDS THAT DID NOT EXIST. Until now a replacement-leave credit could only be created by a
 * MANAGER: elected off the roster (`accrueToil`), or banked automatically when a rest-day attendance
 * correction was approved (`maybeAutoAccrueOnApprovalTx`). An employee could not ask for one at all. This
 * module is the employee's path in: they declare the dates they worked, a line manager approves, and the
 * credit is minted at that moment with its expiry counted from THE APPROVAL.
 *
 * FOUR CONTROLS, AND WHERE EACH ONE LIVES — because the whole risk of a self-service button is that it
 * becomes a way around a control the manager route enforces.
 *
 *  1. THE MODULE. Replacement leave is a chargeable add-on. `assertModuleEnabled` refuses a submission
 *     without it, so the page stays visible and read-only and no new credits are granted.
 *
 *  2. THE EMPLOYEE-REQUEST SWITCH. Off by default. Checked HERE, in the service, not only in the UI —
 *     hiding the button is a courtesy, refusing the POST is the control, and a server action is one
 *     `curl` away from the hidden button being irrelevant.
 *
 *  3. ELIGIBILITY. Resolved through core/replacement-eligibility.ts AS OF the submission date, so an
 *     employee who transferred out of a qualifying department last week is judged on the assignment they
 *     actually held. Checked at submit AND re-checked at approval against the SAME date — never against
 *     the org chart as it stands on approval day, which would let a transfer invalidate a request the
 *     employee already made correctly.
 *
 *  4. THE FIRST SCHEDULE GATE, which is a LEGAL one and the reason this file is careful. An employee at
 *     or below the statutory overtime protection threshold is entitled to overtime CASH, not banked time.
 *     They may bank it only where the company has switched the override on AND their own agreement is
 *     recorded. It is checked at SUBMIT so the employee is told immediately rather than after a manager's
 *     approval, and — this is the part that matters — it is checked AGAIN at approval, inside
 *     `bankToilCreditTx`, which is shared verbatim with the manager route. The submit-time check is a
 *     courtesy; the accrual-time one is the guarantee, and it cannot be bypassed by any caller because it
 *     sits below the fork where both paths meet.
 *
 * NOT MODELLED AS A `leave_request`. See migration 0381's header: `leave_request` means TIME TAKEN in the
 * balance check, the calendar and payroll's unpaid days, and this is a claim for time already worked.
 *
 * APPROVAL IS `assertCanDecide`, NOT THE MULTI-LEVEL TEMPLATE CHAIN. The approved plan states the
 * reporter asked for line-manager approval only, and `assertCanDecide` (core/approvals.ts) is exactly
 * that — admin-or-active-administrative-manager with a self-grant ban — already shared between leave and
 * attendance corrections. `core/leave-approval-template.ts`'s workflow chain is deliberately not used;
 * if that is ever wanted it is a different ticket with a different answer for what a partial approval of
 * a multi-date request would even mean.
 */
import { and, desc, eq, inArray, isNotNull, isNull, ne,sql,type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { decodeJsonFieldRows, jsonFieldsSql, jsonRowsSql } from '../db/json-fields';
import { lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { lockLeaveDependencyConfigurationTx,lockLeaveDependencyReadConfigurationTx, lockLeaveDependenciesTx, LeaveDependencyUnavailable } from './leave-dependency-lock';
import {isOwnPersonTx,ownPersonPredicate} from './own-person';
import {scopeOf} from '../lib/delegation-scope';
import {withDelegatedRequestEffectTx} from './delegated-request-effect';
import { actorOf, appendEvent } from '../db/events';
import { assertCanDecide,assertAssignedWorkPrincipalTx,administersCompanySql,decisionEmploymentAuthorityTx,decisionEmploymentAuthoritySql,type TaskCallerSql } from './approvals';
import {
  attendance,
  company,
  domainEvent,
  employment,
  person,
  replacementLeaveRequest,
  replacementLeaveRequestDate,
  toilAccrual,
  LEGACY_CLAIM_SOURCE_TYPE,
  type ReplacementClaimSourceType,
  type ReplacementLeaveRequestStatus,
  type ReplacementLeaveRequestUnit,
  type ToilWorkedDayKind,
} from '../db/schema';
import { creditHeldReasonTx, firstScheduleStandingTx } from './first-schedule-protection';
import { assertModuleEnabled, isModuleEnabled, ModuleNotEnabledError } from './entitlements';
import { mayAskForReplacementCreditTx } from './replacement-eligibility';
import {
  leaveCreditClaimReview,
  accrueExtendedWorkdayToilTx,
  accrueSelfDeclaredToilTx,
  extendedHoursDayForEmploymentTx,
  grantEachOrRefuseExpired,
  LeaveCreditSectionMismatchError,
  replacementCreditRulesTx,
  resolveWorkedDayKindTx,
  ToilAlreadyAccruedError,
  ToilExtendedHoursBelowThresholdError,
  ToilNotEligibleError,
  ToilOrdinaryWorkingDayError,
} from './toil';
// r336 cbfa8b0b — DIRECTION 1 of the double-claim check, from the ONE module that also serves direction 2
// (core/attendance.ts's overtime request). See core/credit-ot-overlap.ts for why it is not two queries.
import {
  approvedOvertimeForDateTx,
  assertNoOvertimeClaimForDatesTx,
  assertNoUndecidedAutoPlanForDatesTx,
  type ApprovedOvertimeOnDate,
} from './credit-ot-overlap';
// r219 — the reason union lives in lib/ so the service and the screens that EXPLAIN it share one list. A
// reason this file can return that the notice map has no entry for fails to typecheck; see that file's
// header for why that mattered enough to move the type out. Same arrangement as lib/entitlement-status.ts.
import type {LeaveCreditClaimReview} from '../lib/leave-credit-claim-review';
import type { ReplacementUnavailableReason } from '../lib/replacement-availability';
import { attendanceClaimWindow, eligibleExtendedMinutes, leaveCreditWindowCredit, type AttendanceClaim, type ExtendedHoursTiers } from '../lib/extended-hours';
import { conversionVersionOn, creditFigures, creditShortfall, type ReplacementCreditResult, type ReplacementCreditRules } from '../lib/replacement-credit-conversion';
import { datedCreditShortfall } from '../lib/toil-dated-credit';
import { formatDmy } from '../lib/date-display';

const STD_DAY_MINUTES = 480; // 8h — the same standard-day convention core/toil.ts and payroll use
const round2 = (n: number) => Math.round(n * 100) / 100;

export class ReplacementRequestDisabledError extends Error {
  constructor(msg = 'Employee-submitted replacement leave requests are not switched on for this company.') {
    super(msg);
    this.name = 'ReplacementRequestDisabledError';
  }
}
export class ReplacementRequestNotEligibleError extends Error {
  constructor(msg = 'You are not eligible to submit a replacement leave request.') {
    super(msg);
    this.name = 'ReplacementRequestNotEligibleError';
  }
}
export class ReplacementRequestInvalidError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'ReplacementRequestInvalidError';
  }
}
export class ReplacementRequestNotPendingError extends Error {
  constructor(msg = 'That replacement leave request has already been decided.') {
    super(msg);
    this.name = 'ReplacementRequestNotPendingError';
  }
}

/**
 * One worked date an employee asks for.
 *
 * ── r336 cbfa8b0b · `sourceType` IS THE CREDITING ROUTE ─────────────────────────────────────────────────
 * A rest day, off day or public holiday ('non_working_day') and extended hours on an ordinary working day
 * ('extended_hours') are validated against opposite facts. ABSENT MEANS NON-WORKING DAY: every row written before r336
 * omits it. `LEGACY_CLAIM_SOURCE_TYPE` names that mapping once so no reader re-decides it.
 *
 * ── 29246f3d Point 2 · THE DATE IS THE WHOLE CLAIM ──────────────────────────────────────────────────────
 * The times and the credit are read from attendance (`attendanceLineTx`). `days`, `fromTime` and `toTime` are still
 * accepted, because older screens, the phone app and the Assistant's review content carry them, and NOTHING READS THEM.
 * The read-only form is not the control; this is.
 */
export type ReplacementRequestLineInput = {
  workedDate: string;
  days?: number;
  fromTime?: string;
  toTime?: string;
  sourceType?: ReplacementClaimSourceType;
};

/**
 * What the employee's My Leave surface needs to decide whether to render the request button at all.
 *
 * Returns `allowed: false` with a REASON rather than a bare boolean, because the reasons are genuinely
 * different things to tell someone: the add-on is not bought, the company has not switched employee
 * requests on, this particular employee is outside the criteria, or the statutory overtime floor protects
 * them and their company has not recorded that it may be traded for banked time. Each one names a
 * DIFFERENT thing to go and change, and several of them are not changeable on the same screen — or on any
 * screen at all.
 *
 * ⚠️ r219 (7966ee35) — AND EVERY CALLER MUST SAY WHICH. The reporter's tenant had this function returning
 * `module_off` for every employee in every company, and `app/leave/page.tsx` rendered the boolean and threw
 * the reason away, so the screen was silent and the customer spent a round turning Leave Config switches on
 * and off. That is the third time a surface in this repo computed a precise cause and rendered nothing
 * (`no_eligibility_match`, 8ebf77ae, was the second). `components/leave/replacement-availability-notice.tsx`
 * is the one place the reasons are put into words; a NEW reason added here without an entry in that map
 * fails `test/r219-replacement-availability-reason.test.ts` rather than rendering silence.
 *
 * THIS IS NOT THE ENFORCEMENT. `submitReplacementLeaveRequest` re-derives all of them server-side; this
 * exists so the UI does not offer a button that would be refused.
 */
export type ReplacementRequestAvailability = {
  allowed: boolean;
  /**
   * `first_schedule_protected` is SEPARATE from `not_eligible` (r219) and the split is the point: an
   * employee outside the company's eligibility criteria is a configuration choice someone can widen, while
   * an employee at or below the statutory overtime wage ceiling is protected by law and the only lawful
   * remedy is the company's own recorded override plus that employee's agreement. Collapsing them told
   * an administrator to go and edit a criteria list that was never the cause.
   */
  reason?: ReplacementUnavailableReason;
  /**
   * The employee is within the First Schedule AND their company allows banking, so the form must ASK for
   * their agreement. False when they are above the wage ceiling (no statutory floor to protect) — and note
   * that a First-Schedule employee whose company has NOT switched the override on comes back
   * `allowed: false`, never `allowed: true` with a checkbox that could not help them.
   */
  requiresFirstScheduleConsent?: boolean;
};

export async function replacementRequestAvailability(
  ctx: SessionContext,
  employmentId: string,
  asOf: string,
  existingTx?:Tx,
): Promise<ReplacementRequestAvailability> {
  if (!isModuleEnabled(ctx, 'toil')) return { allowed: false, reason: 'module_off' };
  const read=async(tx:Tx)=>{
    const resolved = await resolvePolicyForTx(tx, employmentId);
    if (!resolved) return { allowed: false, reason: 'no_employment' as const };
    const { policy } = resolved;
    // r219 — THE TWO COMPANY SWITCHES ARE TWO REASONS, not one. The approved plan enumerates them
    // separately to the reporter ("not enabled for this company" and "employee submission switched off")
    // and they genuinely are: with the first off nothing about replacement leave works at all, while with
    // only the second off the company banks credits off the roster and merely does not let employees ask.
    // Collapsed, a screen could only name both switches and say one of them was off, which is the same
    // guess the reporter was already making by hand.
    if (!policy || !policy.enabled) return { allowed: false, reason: 'not_enabled' as const };
    if (!policy.employeeRequestEnabled) return { allowed: false, reason: 'employee_requests_off' as const };
    const eligible = await mayAskForReplacementCreditTx(tx, { employmentId, asOf, choice: policy });
    if (!eligible) return { allowed: false, reason: 'not_eligible' as const };
    // The statutory floor decides whether the form shows a consent box — and, when the company has not
    // switched the override on, whether the button appears at all. Asking here rather than letting the
    // employee fill in a form that submit would refuse.
    const standing = await firstScheduleStandingTx(tx, { employmentId, country: resolved.country, asOf });
    // cc6006e7 — no salary on record: submit would refuse, so the button is not offered and HR is told why.
    if (standing === 'unknown') return { allowed: false, reason: 'hr_check_needed' as const };
    const firstSchedule = standing === 'protected';
    // r219 — its OWN reason, not `not_eligible`. `assertFirstScheduleSubmissionAllowedTx` below already
    // throws a distinct message for this at submit time; the availability read was the half that flattened
    // it, so a screen explaining the absence would have sent an administrator to the criteria list.
    if (firstSchedule && !policy.allowFirstScheduleEligible)
      return { allowed: false, reason: 'first_schedule_protected' as const };
    return { allowed: true, requiresFirstScheduleConsent: firstSchedule };
  };
  return existingTx?read(existingTx):withTenant(ctx,read);
}

/** The employee's company policy and what its credits are calculated with, or null when the employment cannot be resolved. */
async function resolvePolicyForTx(tx: Tx, employmentId: string) {
  const [emp] = await tx
    .select({ companyId: employment.companyId, country: company.country })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(eq(employment.id, employmentId))
    .limit(1);
  if (!emp) return null;
  const { row, ...rules } = (await replacementCreditRulesTx(tx, [emp.companyId])).get(emp.companyId)!;
  return { companyId: emp.companyId, country: emp.country, policy: row, rules };
}

/**
 * 3fb1a611 (r299) · the kind of day one date is for one employment — what the Leave Credit request form shows
 * beside each date worked ("Rest day", "Off day", "Public holiday", or that an ordinary working day cannot
 * earn a credit). Read-only, RLS-scoped (an employee can resolve their own schedule), and NOT the control:
 * submission and approval re-resolve it and refuse a working day.
 */
export function workedDayKindForEmployment(ctx: SessionContext, employmentId: string, date: string) {
  return withTenant(ctx, (tx) => resolveWorkedDayKindTx(tx, employmentId, date,ctx));
}

/**
 * r336 cbfa8b0b · SECTION B'S READ-ONLY ROW, for one date — the scheduled shift end, the actual clock-out
 * and the measured extended minutes the credit will be derived from. Read-only, RLS-scoped (an employee can
 * resolve their own schedule and their own attendance), and NOT the control: submission and approval both
 * re-resolve every one of these and refuse a date that no longer qualifies.
 */
/**
 * ⚠️ r365 cbfa8b0b — THIS IS THE **SCREEN's** READ, AND IT IS WIDER THAN THE KERNEL's ON PURPOSE.
 *
 * `extendedHoursDayForEmploymentTx` (core/toil.ts → the attendance pack) is on the SUBMIT and ACCRUAL
 * paths, once per row. This function is on neither: its only callers are the two server actions that feed
 * the Leave Credit request table. So the approved-overtime lookup — one extra indexed query per date the
 * employee picks — is added HERE rather than inside the shared kernel read, where it would have cost a
 * query per row on every submission to answer a question no kernel path asks.
 *
 * Nothing this returns is an input to any figure the server keeps. `shiftStart`, `actualClockIn` and `approvedOtPlan`
 * are what the row's Attendance panel prints, and `claim` is what an employee's two time cells print. Read-only and
 * RLS-scoped, and NOT the control: submission and approval re-resolve all of it.
 */
export type LeaveCreditExtendedDayView = {
  kind: ToilWorkedDayKind;
  /** Display only — the shift WINDOW's start. Null on the company-policy branch (no assigned shift). */
  scheduleName: string | null;
  shiftCode: string | null;
  shiftName: string | null;
  attendanceRecordPresent: boolean;
  shiftStart: string | null;
  shiftEnd: string | null;
  /** Display only — the clock-IN. Null when the day has no attendance row or was never clocked in. */
  actualClockIn: string | null;
  actualClockOut: string | null;
  measuredExtendedMinutes: number;
  /** 29246f3d Point 2 · the window an employee's claim on this date covers, read from attendance (or why it has none).
   *  The form's two time cells print it. Submission and approval read it again for themselves. */
  claim: AttendanceClaim;
  /**
   * The APPROVED overtime already on this date, or null. It pre-explains the refusal
   * `assertNoOvertimeClaimForDatesTx` hands this employee at submit; see core/credit-ot-overlap.ts for
   * why the pending half of that block is deliberately not shown here.
   */
  approvedOtPlan: ApprovedOvertimeOnDate | null;
};

export function extendedHoursDayForEmployment(
  ctx: SessionContext,
  employmentId: string,
  date: string,
): Promise<LeaveCreditExtendedDayView> {
  return withTenant(ctx, async (tx) => {
    const day = await extendedHoursDayForEmploymentTx(tx, employmentId, date,ctx);
    return { ...day, claim: attendanceClaimWindow(day), approvedOtPlan: await approvedOvertimeForDateTx(tx, employmentId, date) };
  });
}

/**
 * r336 · WHETHER SECTION B IS OFFERED TO THIS EMPLOYEE AT ALL, and on what figures.
 *
 * Returns null when the company has not switched extended hours on, which is every company on release
 * (r334 shipped the switch defaulting to false). The page draws no Section B for a null, and the service
 * refuses an extended-hours line for the same company regardless — the hidden section is the courtesy and
 * the refusal is the control, the same arrangement the employee-request switch already uses.
 *
 * The company's tables come back with it because the form has to show the employee the credit their window earns,
 * and a form that used the defaults while the company had changed a table would promise a credit the approval refuses.
 */
export function extendedHoursOfferForEmployment(
  ctx: SessionContext,
  employmentId: string,
): Promise<ExtendedHoursTiers | null> {
  return withTenant(ctx, async (tx) => {
    const resolved = await resolvePolicyForTx(tx, employmentId);
    if (!resolved) return null;
    return resolved.rules.extendedHoursEnabled ? creditFigures(resolved.rules) : null;
  });
}

/** What the Leave Credit table needs to draw itself: the conversion tables, and whether an ordinary day may claim. */
export type LeaveCreditOffer = {
  /**
   * Break, grace and every version of the company's conversion tables. ALWAYS PRESENT since r358, for every day type. The
   * version of the worked date gives the figure the employee is shown and the figure the approval banks.
   */
  tiers: ExtendedHoursTiers;
  /**
   * Whether an ORDINARY WORKING DAY may earn a credit at all — the extended-hours switch, which is what
   * its name always said and, after r358, the whole of what it governs.
   *
   * ⚠️ THIS SEPARATION IS THE ITEM. `extendedHoursOfferForEmployment` above returns null when the switch
   * is off, and the Leave Credit table read that null as "no tiers exist", which made every row that
   * claimed a window unsubmittable. The switch is off on every company, so building the approved rule on
   * top of it would have switched Leave Credit off for all of them — which is why 70294f7a was parked
   * rather than shipped. Two facts, two fields.
   */
  ordinaryDayAllowed: boolean;
};

/**
 * r358 — the tiers AND the ordinary-day switch, as two separate facts.
 *
 * Null only when there is no resolved policy for the employment at all, which is the one case in which
 * the table cannot be drawn.
 */
export function leaveCreditOfferForEmployment(ctx: SessionContext, employmentId: string, existingTx?:Tx): Promise<LeaveCreditOffer | null> {
  const read=async(tx:Tx)=>{
    const resolved = await resolvePolicyForTx(tx, employmentId);
    if (!resolved) return null;
    return { tiers: creditFigures(resolved.rules), ordinaryDayAllowed: resolved.rules.extendedHoursEnabled };
  };
  return existingTx?read(existingTx):withTenant(ctx,read);
}

/** The day's facts an employee's line is read from (core/toil.ts → the attendance pack, or the recorded formula). */
type AttendanceLineDay = Awaited<ReturnType<typeof extendedHoursDayForEmploymentTx>>;
type AttendanceLine = {
  claimStart: string;
  claimEnd: string;
  days: number;
  minutes: number;
  shiftEnd: string | null;
  actualClockOut: string | null;
  review: LeaveCreditClaimReview;
};

/** Owner decision D4 (22 December 2026): no clocking, no claim, until an attendance correction is approved. */
function attendanceTimesRefusal(lines: { workedDate: string; claim: AttendanceClaim }[]): ReplacementRequestInvalidError | null {
  const named = (state: AttendanceClaim['state']) =>
    lines.filter((l) => l.claim.state === state).map((l) => formatDmy(l.workedDate)).join(', ');
  const noClocking = named('noClocking');
  if (noClocking)
    return new ReplacementRequestInvalidError(
      `No clock-in or clock-out is on record for ${noClocking}. Ask for an attendance correction first, then claim it.`,
    );
  const noShiftEnd = named('noShiftEnd');
  if (noShiftEnd)
    return new ReplacementRequestInvalidError(
      `No shift end is on record for ${noShiftEnd}, so the extra hours cannot be counted. Ask HR to add the credit.`,
    );
  return null;
}

/**
 * 29246f3d Point 2 · ONE EMPLOYEE LINE, FROM ATTENDANCE: its window, its counted minutes and its credit. Submission,
 * approval and the approver's queue all call this, so they cannot answer differently for the same attendance. The window
 * is `attendanceClaimWindow`'s and the credit is the rule that was already there; nothing the client posted reaches here.
 */
async function attendanceLineTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    unit: ReplacementLeaveRequestUnit;
    /** Extended hours on an ordinary working day, rather than a rest day, off day or public holiday. */
    extended: boolean;
    day: AttendanceLineDay;
    tiers: ExtendedHoursTiers;
  },
): Promise<AttendanceLine> {
  const claim = attendanceClaimWindow(p.day);
  if (claim.state !== 'ready') throw attendanceTimesRefusal([{ workedDate: p.workedDate, claim }]);
  const { claimStart, claimEnd } = claim;
  const review = await leaveCreditClaimReviewTx(tx, ctx, {
    employmentId: p.employmentId, workedDate: p.workedDate, claimStart, claimEnd, timesFrom: 'attendance',
  });
  const line = (days: number, minutes: number): AttendanceLine => ({
    claimStart, claimEnd, days, minutes, review, shiftEnd: p.extended ? p.day.shiftEnd : null, actualClockOut: p.day.actualClockOut,
  });
  const dayType = p.extended ? 'workday' as const : p.day.kind;
  const belowThreshold = (countedMinutes: number) =>
    new ToilExtendedHoursBelowThresholdError([creditShortfall(p.tiers, { workedDate: p.workedDate, dayType, countedMinutes })]);
  if (review.basis === 'unavailable')
    throw new ReplacementRequestInvalidError('Review the current dated Replacement Credit eligibility before submitting.');
  // An Hour request keeps its own rule, the hours over a standard day, now on the hours attendance shows. A date whose
  // parts are credited separately has no single proportion, so it takes the reviewed credit below whatever the unit.
  if (p.unit === 'hour' && !p.day.mixedClasses) {
    const worked = eligibleExtendedMinutes({ claimStart, claimEnd, shiftEnd: null, actualClockOut: null });
    const minutes = review.basis === 'formula' ? Math.min(worked, review.boundMinutes) : worked;
    if (minutes <= 0) throw belowThreshold(0);
    return line(round2(minutes / STD_DAY_MINUTES), minutes);
  }
  if (review.basis === 'formula') {
    if (review.status === 'ready' && review.creditDays !== null && review.eligibleMinutes !== null)
      return line(review.creditDays, review.eligibleMinutes);
    if (review.reason === 'belowThreshold')
      throw review.datedParts ? new ToilExtendedHoursBelowThresholdError(datedCreditShortfall(review.datedParts, p.tiers)) : belowThreshold(review.eligibleMinutes ?? 0);
    throw new ReplacementRequestInvalidError('Review the current dated Replacement Credit eligibility before submitting.');
  }
  // r406 — the one window → days step the screen, HR's grant and the approval share.
  const { countedMinutes, days } = leaveCreditWindowCredit({
    workedDate: p.workedDate, dayType, claimStart, claimEnd, shiftEnd: p.day.shiftEnd, actualClockOut: p.day.actualClockOut, tiers: p.tiers,
  });
  if (days <= 0) throw belowThreshold(countedMinutes);
  return line(days, countedMinutes);
}

/** The columns one attendance line is stored in: at submission, and again with what the approval banked. */
const storedAttendanceLine = (l: Pick<AttendanceLine, 'claimStart' | 'claimEnd' | 'days' | 'minutes' | 'shiftEnd' | 'actualClockOut'>) => ({
  days: l.days.toFixed(2),
  hours: round2(l.minutes / 60).toFixed(2),
  fromTime: l.claimStart,
  toTime: l.claimEnd,
  shiftEnd: l.shiftEnd,
  actualClockOut: l.actualClockOut,
  eligibleMinutes: l.minutes,
});
type AttendanceStoredLine = ReturnType<typeof storedAttendanceLine> & {
  tenantId: string;
  subjectEmploymentId: string;
  workedDate: string;
  sourceType: ReplacementClaimSourceType | null;
  workedDayKind: ToilWorkedDayKind;
};

/**
 * 29246f3d Point 2 · WHICH RULE A PENDING REQUEST WAS SENT UNDER. A request sent before the change carries times its
 * employee typed and keeps them until it is decided. Every request sent after it appends this event in the transaction
 * that writes the request, so the two are told apart by what was recorded and never by comparing a date with a release.
 * An event because the request's own columns have nowhere to say it, and `replacement-leave-request.submitted` allows no
 * extra key (migration 0622). Read as an identity that can see the employment, which is what may read the event.
 */
const TIMES_FROM_ATTENDANCE_EVENT = 'replacement-leave-request.times-from-attendance';
async function timesFromAttendanceTx(tx: Tx, ctx: SessionContext, requestId: string): Promise<boolean> {
  const [marker] = await tx.select({ id: domainEvent.id }).from(domainEvent)
    .where(and(eq(domainEvent.tenantId, ctx.tenantId), eq(domainEvent.aggregateType, 'replacement-leave-request'),
      eq(domainEvent.aggregateId, requestId), eq(domainEvent.eventType, TIMES_FROM_ATTENDANCE_EVENT)))
    .limit(1);
  return marker !== undefined;
}

/**
 * cc6006e7 stage 2 · THE CREDIT OF A TYPED WINDOW UNDER A LATER VERSION OF THE TABLES, or null when the stored figures stand.
 *
 * A request sent before 29246f3d Point 2 carries the days its web version worked out with the company's first tables. While
 * the first version applies to a worked date those days are the right rule's and are granted as they were stored, as
 * before. That web version knows no other version, so when it runs beside this one or comes back, a line it stores for a
 * date under a later version has the wrong rule's days: the typed window is read through the table instead. The approval
 * and the approver's list both ask this. A request in hours keeps its own rule.
 */
async function typedLineCreditTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; unit: ReplacementLeaveRequestUnit; workedDate: string; fromTime: string | null; toTime: string | null; rules: ReplacementCreditRules },
): Promise<ReplacementCreditResult | null> {
  if (p.unit !== 'day' || !p.fromTime || !p.toTime || conversionVersionOn(p.rules.versions, p.workedDate).startsOn === null) return null;
  const day = await extendedHoursDayForEmploymentTx(tx, p.employmentId, p.workedDate, ctx);
  return leaveCreditWindowCredit({
    workedDate: p.workedDate, dayType: day.kind, claimStart: p.fromTime, claimEnd: p.toTime,
    shiftEnd: day.shiftEnd, actualClockOut: day.actualClockOut, tiers: p.rules,
  });
}

/** Every line of one attendance-timed request, read again for its approval. A date that no longer has both clocks, or
 *  whose day kind has moved, refuses the whole request, as every other approval check does. */
async function attendanceLinesForApprovalTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; unit: ReplacementLeaveRequestUnit; lines: (typeof replacementLeaveRequestDate.$inferSelect)[]; rules: ReplacementCreditRules },
): Promise<Map<string, AttendanceLine>> {
  const days: { line: (typeof p.lines)[number]; extended: boolean; day: AttendanceLineDay }[] = [];
  for (const line of p.lines) {
    const extended = line.sourceType === 'extended_hours';
    const day = await extendedHoursDayForEmploymentTx(tx, p.employmentId, line.workedDate, ctx);
    // A date whose parts are credited separately keeps its own rule whatever its label (decide, below).
    if (!day.mixedClasses && extended !== (day.kind === 'workday')) {
      if (extended) throw new LeaveCreditSectionMismatchError('B', [line.workedDate]);
      throw new ToilOrdinaryWorkingDayError([line.workedDate]);
    }
    days.push({ line, extended, day });
  }
  const refusal = attendanceTimesRefusal(days.map(({ line, day }) => ({ workedDate: line.workedDate, claim: attendanceClaimWindow(day) })));
  if (refusal) throw refusal;
  const read = new Map<string, AttendanceLine>();
  for (const { line, extended, day } of days)
    read.set(line.id, await attendanceLineTx(tx, ctx, { employmentId: p.employmentId, workedDate: line.workedDate, unit: p.unit, extended, day, tiers: p.rules }));
  return read;
}

export type SubmitReplacementRequestResult = { requestId: string; totalDays: number; totalHours: number };

/**
 * Submit a replacement-leave request. Writes the header + one line per worked date. GRANTS NOTHING — the
 * credit is minted only when a line manager approves (`decideReplacementLeaveRequest`), which is what
 * makes the approval date the honest anchor for the expiry period.
 */
export type SubmitReplacementRequestInput={employmentId:string;leaveTypeId?:string|null;unit:ReplacementLeaveRequestUnit;lines:ReplacementRequestLineInput[];reason?:string;firstScheduleConsent?:boolean;today:string;
 /** AI v2 W2 (owner decision 3 November 2026, "Employee ticks consent on card"): a review prepared from chat for a First
  * Schedule employee before they have ticked the agreement. Preparation only: the First Schedule gate still runs (a
  * company that does not allow it still refuses), the review records NO agreement, and no request is ever written from
  * such a preparation (writePreparedReplacementLeaveRequestTx refuses it). The agreement is the person's own tick at
  * Confirm, which prepares again with `firstScheduleConsent: true`. Never set together with `firstScheduleConsent`. */
 firstScheduleConsentPending?:true};
/** Read-only half of the actual canonical request owner; no rehearsal/temporary writes. Callers own
 * dependency/credit intervals when composing a reviewed command. Ordinary API keeps its own transaction. */
export async function prepareReplacementLeaveRequestTx(tx:Tx,ctx:SessionContext,input:SubmitReplacementRequestInput){
 const p={...input,lines:input.lines.map(line=>({...line}))};ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))};
  // Control 1 — the chargeable add-on. No module, no new credits, and no request that would mint one.
  assertModuleEnabled(ctx, 'toil');

  if (p.lines.length === 0) throw new ReplacementRequestInvalidError('Add at least one worked date.');
  const seen = new Set<string>();
  for (const l of p.lines) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.workedDate)) throw new ReplacementRequestInvalidError('Enter a valid worked date.');
    if (l.workedDate > p.today)
      throw new ReplacementRequestInvalidError('You cannot claim replacement leave for a date in the future.');
    if (seen.has(l.workedDate))
      throw new ReplacementRequestInvalidError('The same worked date appears more than once.');
    seen.add(l.workedDate);
  }

  // r336 — a row's section decides which facts it is validated against. An untagged row is a non-working day.
  const extendedLine = (l: ReplacementRequestLineInput) => (l.sourceType ?? LEGACY_CLAIM_SOURCE_TYPE) === 'extended_hours';
  // An Hour request credits a proportion of the day and an extended-hours row a tier, so one request cannot hold both.
  if (p.unit !== 'day' && p.lines.some(extendedLine))
    throw new ReplacementRequestInvalidError('Extended ordinary-day work is always credited in days.');

    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyReadConfigurationTx(tx,ctx.tenantId);
    const [visible]=await tx.select({id:employment.id}).from(employment).where(and(eq(employment.id,p.employmentId),eq(employment.tenantId,ctx.tenantId))).limit(1);
    if(!visible)throw new ReplacementRequestInvalidError('No employment on record for this request.');
    await lockLeaveDependenciesTx(tx,ctx.tenantId,[visible.id]);
    const [credit]=await tx.execute<{owned:boolean}>(sql`select pg_try_advisory_xact_lock(hashtextextended(${ctx.tenantId+':'+visible.id},0)) as owned`);if(credit?.owned!==true)throw new LeaveDependencyUnavailable();
    const resolved = await resolvePolicyForTx(tx, p.employmentId);
    if (!resolved) throw new ReplacementRequestInvalidError('No employment on record for this request.');
    const { policy } = resolved;
    if (!policy || !policy.enabled) throw new ReplacementRequestDisabledError('Replacement leave is not enabled for this company.');

    // Control 2 — the employee-request switch, enforced SERVER-SIDE. The hidden button is not the control.
    if (!policy.employeeRequestEnabled) throw new ReplacementRequestDisabledError();

    // Control 3 — eligibility, as of the SUBMISSION date.
    const eligible = await mayAskForReplacementCreditTx(tx, { employmentId: p.employmentId, asOf: p.today, choice: policy });
    if (!eligible) throw new ReplacementRequestNotEligibleError();

    // Control 4 (submit-time half) — the First Schedule gate, so the employee finds out NOW rather than
    // after a manager has approved something that cannot legally be granted. The binding half runs inside
    // bankToilCreditTx at approval; this one only saves a wasted round trip.
    await assertFirstScheduleSubmissionAllowedTx(tx, {
      employmentId: p.employmentId,
      country: resolved.country,
      asOf: p.today,
      allowFirstScheduleEligible: policy.allowFirstScheduleEligible,
      consent: p.firstScheduleConsent === true,
      consentPending: p.firstScheduleConsentPending === true,
    });

    const tiers = resolved.rules;
    if (p.lines.some(extendedLine) && !tiers.extendedHoursEnabled)
      throw new ReplacementRequestDisabledError('Extended hours on an ordinary working day are not switched on for this company.');

    // The day's own facts, for every line: the roster's day kind, the scheduled shift end and the two clocks. The same
    // read runs again at approval, which is the binding moment; this half tells the employee now rather than after a
    // manager has approved nothing.
    const days = new Map<string, AttendanceLineDay>();
    for (const l of p.lines)
      days.set(l.workedDate, await extendedHoursDayForEmploymentTx(tx, p.employmentId, l.workedDate,ctx));
    // 3fb1a611 (r299) — a date in the wrong section is refused naming every offending date. A row the screen tagged gets
    // the sentence that says which kind of day it is; an untagged row keeps r299's message.
    const kindOf = (l: ReplacementRequestLineInput) => days.get(l.workedDate)!.kind;
    const datesWhere = (test: (l: ReplacementRequestLineInput) => boolean) => p.lines.filter(test).map((l) => l.workedDate);
    const notWorkingDays = datesWhere((l) => extendedLine(l) && kindOf(l) !== 'workday');
    if (notWorkingDays.length > 0) throw new LeaveCreditSectionMismatchError('B', notWorkingDays);
    const taggedWorkingDays = datesWhere((l) => !extendedLine(l) && l.sourceType != null && kindOf(l) === 'workday');
    if (taggedWorkingDays.length > 0) throw new LeaveCreditSectionMismatchError('A', taggedWorkingDays);
    const untaggedWorkingDays = datesWhere((l) => l.sourceType == null && kindOf(l) === 'workday');
    if (untaggedWorkingDays.length > 0) throw new ToilOrdinaryWorkingDayError(untaggedWorkingDays);

    // The double-bank guard, applied EARLY as a courtesy. `toil_accrual`'s unique index is the real one and
    // it is re-checked at approval — a manager could bank one of these dates off the roster in between —
    // but refusing at submit is a much better experience than an approval that half-fails.
    const dates = p.lines.map((l) => l.workedDate);
    const already = await tx
      .select({ workedDate: toilAccrual.workedDate })
      .from(toilAccrual)
      .where(
        and(
          eq(toilAccrual.employmentId, p.employmentId),
          inArray(toilAccrual.workedDate, dates),
          // 3fb1a611: a REVERSED credit was never banked (migration 0469), so it does not block a new claim.
          ne(toilAccrual.status, 'reversed'),
        ),
      );
    if (already.length > 0) {
      throw new ToilAlreadyAccruedError(
        `Replacement leave has already been banked for ${already.map((a) => a.workedDate).join(', ')}.`,
      );
    }

    // ── r336 · DIRECTION 1 OF THE DOUBLE-CLAIM CHECK ────────────────────────────────────────────────────
    // The same worked day is cash XOR time in lieu (ADR-0033). An overtime claim already open for one of
    // these dates refuses the credit; rejecting or cancelling it releases the block. The mirror question —
    // an overtime claim filed on a date whose credit is open — is asked by core/attendance.ts through the
    // SAME predicate, which is the only reason the two can never disagree about what "open" means.
    await assertNoOvertimeClaimForDatesTx(tx, p.employmentId, dates);

    // 29246f3d Point 2 — every line's times and credit, from attendance. A date with nothing to read is refused for
    // the whole request, naming all of them (D4).
    const refusal = attendanceTimesRefusal([...days].map(([workedDate, day]) => ({ workedDate, claim: attendanceClaimWindow(day) })));
    if (refusal) throw refusal;
    const storedLines: AttendanceStoredLine[] = [];
    for (const l of p.lines) {
      const day = days.get(l.workedDate)!;
      const line = await attendanceLineTx(tx, ctx, { employmentId: p.employmentId, workedDate: l.workedDate, unit: p.unit, extended: extendedLine(l), day, tiers });
      storedLines.push({
        tenantId: ctx.tenantId,
        subjectEmploymentId: p.employmentId,
        workedDate: l.workedDate,
        ...storedAttendanceLine(line),
        // NULL for an untagged row, on purpose: the column's documented meaning is "written before r336".
        sourceType: l.sourceType ?? null,
        workedDayKind: day.kind,
      });
    }

    const totalDays = round2(storedLines.reduce((sum, l) => sum + Number(l.days), 0));
    const totalHours = round2(storedLines.reduce((sum, l) => sum + l.eligibleMinutes, 0) / 60);
    if (totalDays <= 0) throw new ReplacementRequestInvalidError('The total must be greater than zero.');

 return {ctx,p,resolved,totalDays,totalHours,dates,storedLines};
}
async function writePreparedReplacementLeaveRequestTx(tx:Tx,prepared:Awaited<ReturnType<typeof prepareReplacementLeaveRequestTx>>,returnEvent=false){
 const {ctx,p,totalDays,totalHours,dates,storedLines}=prepared;
 // AI v2 W2: a preparation awaiting the person's own First Schedule agreement is never written as a request.
 if(p.firstScheduleConsentPending!==undefined)throw new ReplacementRequestInvalidError('Your agreement is needed before this request can be submitted.');
    const [header] = await tx
      .insert(replacementLeaveRequest)
      .values({
        tenantId: ctx.tenantId,
        employmentId: p.employmentId,
        leaveTypeId: p.leaveTypeId ?? null,
        unit: p.unit,
        totalDays: totalDays.toFixed(2),
        totalHours: totalHours.toFixed(2),
        reason: p.reason?.trim() || null,
        submittedOn: p.today,
        status: 'pending',
        firstScheduleConsent: p.firstScheduleConsent === true ? true : null,
      })
      .returning({ id: replacementLeaveRequest.id });

    await tx.insert(replacementLeaveRequestDate).values(storedLines.map(line=>({...line,requestId:header.id})));

    const submittedEventId=await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'replacement-leave-request',
      aggregateId: header.id,
      eventType: 'replacement-leave-request.submitted',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: {
        unit: p.unit,
        totalDays,
        totalHours,
        dates,
        submittedOn: p.today,
        // r336 — the two sections named on the audit event, so a reader of the log can tell an
        // extended-hours claim from a rest-day one without joining back to the lines.
        // `nonWorkingDayDates` names DECLARED days, the lines with no counted minutes, and nothing is declared any
        // more. These seven keys are exact: migration 0622 compares them with the lines.
        nonWorkingDayDates: [] as string[],
        extendedHoursDates: storedLines.filter((l) => l.sourceType === 'extended_hours')
          .map((l) => ({ workedDate: l.workedDate, eligibleMinutes: l.eligibleMinutes, days: Number(l.days) })),
      },
    },{returnId:returnEvent});
    // 29246f3d Point 2 — how the approval knows that this request's times are attendance's and not typed.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'replacement-leave-request',
      aggregateId: header.id,
      eventType: TIMES_FROM_ATTENDANCE_EVENT,
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: { dates: storedLines.map((l) => ({ workedDate: l.workedDate, claimStart: l.fromTime, claimEnd: l.toTime })) },
    });

 return {requestId:header.id,totalDays,totalHours,submittedEventId};
}
/** Same ordinary pending header/lines/event and public return shape; no grant on submission. */
/** `existingTx` — D13 (mobile M12): the caller's transaction (the mobile command receipt's), so the receipt and
 *  the request commit or roll back together. Omitted: its own transaction, as before. Same preparation, same
 *  dependency locks, same write on both paths. */
export async function submitReplacementLeaveRequest(ctx:SessionContext,p:SubmitReplacementRequestInput,existingTx?:Tx):Promise<SubmitReplacementRequestResult>{
 const captured={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))},input={...p,lines:p.lines.map(line=>({...line}))};
 const run=async(tx:Tx):Promise<SubmitReplacementRequestResult>=>{const result=await writePreparedReplacementLeaveRequestTx(tx,await prepareReplacementLeaveRequestTx(tx,captured,input));return {requestId:result.requestId,totalDays:result.totalDays,totalHours:result.totalHours};};
 return existingTx?run(existingTx):withTenant(captured,run);
}
/** Private reviewed source preparation; raw preparations never become an exported effect API. */
async function reviewedReplacementPreparationTx(tx:Tx,ctx:SessionContext,input:SubmitReplacementRequestInput){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))};input={...input,lines:input.lines.map(line=>({...line}))};
 const prepared=await prepareReplacementLeaveRequestTx(tx,ctx,input),dates=[...prepared.dates].sort();
 // One typed date[] built from one bound parameter per date. Interpolating the JS array directly makes
 // drizzle emit a parenthesised parameter LIST, so `(${dates})::date[]` casts a bare date string (or a
 // row) to date[] and Postgres refuses it as a malformed array literal for every request.
 const dateArray=sql`ARRAY[${sql.join(dates.map(date=>sql`${date}::date`),sql`, `)}]::date[]`;
 // Bounded own-subject row versions, not other employees or a guessed global epoch. Formula proof
 // supplies its real calculation/source revision; legacy schedule facts remain semantic evidence.
 const versions=await tx.execute<{kind:string;id:string;revision:string}>(sql`select * from (
 select 'employment' as kind,id::text,xmin::text as revision from public.employment where id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid
 union all select 'company',id::text,xmin::text from public.company where id=${prepared.resolved.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid
 union all select 'toil_policy',id::text,xmin::text from public.toil_policy where company_id=${prepared.resolved.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid
 union all select 'compensation',id::text,xmin::text from public.compensation where employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid
 union all select 'assignment',id::text,xmin::text from public.assignment where employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid
 union all select 'attendance',id::text,xmin::text from public.attendance where employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid and attendance_date=any(${dateArray})
 union all select 'attendance_correction',id::text,xmin::text from public.attendance_correction where employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid and attendance_date=any(${dateArray})
 union all select 'toil_accrual',id::text,xmin::text from public.toil_accrual where employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid and worked_date=any(${dateArray})
 union all select 'replacement_request',q.id::text,q.xmin::text from public.replacement_leave_request q where q.employment_id=${input.employmentId}::uuid and q.tenant_id=${ctx.tenantId}::uuid and exists(select 1 from public.replacement_leave_request_date d where d.request_id=q.id and d.tenant_id=q.tenant_id and d.worked_date=any(${dateArray}))
 union all select 'replacement_date',id::text,xmin::text from public.replacement_leave_request_date where subject_employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid and worked_date=any(${dateArray})
 union all select 'roster',id::text,xmin::text from public.roster_assignment where employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid and shift_date=any(${dateArray})
 union all select 'shift_arrangement',id::text,xmin::text from public.employment_shift_arrangement where employment_id=${input.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid
 ) evidence order by kind,id limit 4097`);if(versions.length>4096)throw new ReplacementRequestInvalidError('The reviewed source is unavailable.');
 const dateEvidence=[];for(const line of prepared.storedLines){dateEvidence.push({date:line.workedDate,day:await extendedHoursDayForEmploymentTx(tx,prepared.p.employmentId,line.workedDate,ctx),credit:await leaveCreditClaimReviewTx(tx,ctx,{employmentId:prepared.p.employmentId,workedDate:line.workedDate,claimStart:line.fromTime,claimEnd:line.toTime,timesFrom:'attendance'})});}
 const review={employmentId:prepared.p.employmentId,leaveTypeId:prepared.p.leaveTypeId??null,unit:prepared.p.unit,totalDays:prepared.totalDays,totalHours:prepared.totalHours,reason:prepared.p.reason?.trim()||null,submittedOn:prepared.p.today,firstScheduleConsent:prepared.p.firstScheduleConsent===true,lines:prepared.storedLines.map(({tenantId,subjectEmploymentId,...line})=>{void tenantId;void subjectEmploymentId;return line;})};
 const reviewedDigest=createHash('sha256').update(JSON.stringify(['replacement-request-review:v1',{tenantId:ctx.tenantId,userId:ctx.userId,personId:ctx.personId},prepared.p,prepared.resolved,review,versions,dateEvidence])).digest('hex');return {prepared,review,reviewedDigest};
}
export async function prepareReviewedReplacementLeaveRequestTx(tx:Tx,ctx:SessionContext,input:SubmitReplacementRequestInput){const {review,reviewedDigest}=await reviewedReplacementPreparationTx(tx,ctx,input);return {review,reviewedDigest};}
/** Fresh canonical source/digest before the private effect; never accepts caller-built preparation. */
export async function submitReviewedReplacementLeaveRequestTx(tx:Tx,ctx:SessionContext,input:SubmitReplacementRequestInput,expectedDigest:string){const current=await reviewedReplacementPreparationTx(tx,ctx,input);if(current.reviewedDigest!==expectedDigest)throw new ReplacementRequestInvalidError('The reviewed source changed.');const result=await writePreparedReplacementLeaveRequestTx(tx,current.prepared,true);if(!result.submittedEventId)throw new ReplacementRequestInvalidError('The submitted event is unavailable.');return {...result,submittedEventId:result.submittedEventId};}
/** Minimal current own request/exact ORIGINAL actor submitted-event receipt. No effect or credit grant. */
export async function readOwnReplacementSubmissionTx(tx:Tx,ctx:SessionContext,requestId:string,eventId:string){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))};
 if(!ctx.userId||!ctx.personId)return null;
 const [row]=await tx.select({id:replacementLeaveRequest.id,employmentId:replacementLeaveRequest.employmentId,status:replacementLeaveRequest.status,totalDays:replacementLeaveRequest.totalDays,totalHours:replacementLeaveRequest.totalHours,submittedOn:replacementLeaveRequest.submittedOn,unit:replacementLeaveRequest.unit})
 .from(replacementLeaveRequest).innerJoin(employment,and(eq(employment.id,replacementLeaveRequest.employmentId),eq(employment.tenantId,replacementLeaveRequest.tenantId))).where(and(eq(replacementLeaveRequest.id,requestId),eq(replacementLeaveRequest.tenantId,ctx.tenantId),eq(employment.personId,ctx.personId))).limit(1);if(!row)return null;
 const lines=await tx.select({workedDate:replacementLeaveRequestDate.workedDate}).from(replacementLeaveRequestDate).where(and(eq(replacementLeaveRequestDate.requestId,row.id),eq(replacementLeaveRequestDate.tenantId,ctx.tenantId),eq(replacementLeaveRequestDate.subjectEmploymentId,row.employmentId))).orderBy(replacementLeaveRequestDate.workedDate);
 const [event]=await tx.select({id:domainEvent.id,payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.id,eventId),eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.aggregateType,'replacement-leave-request'),eq(domainEvent.aggregateId,row.id),eq(domainEvent.eventType,'replacement-leave-request.submitted'),eq(domainEvent.actorType,'user'),eq(domainEvent.actorId,ctx.userId),eq(domainEvent.subjectEmploymentId,row.employmentId))).limit(1);
 const payload=event?.payload as {unit?:unknown;totalDays?:unknown;totalHours?:unknown;dates?:unknown;submittedOn?:unknown}|null;
 if(!event||!payload||payload.unit!==row.unit||typeof payload.totalDays!=='number'||!Number.isFinite(payload.totalDays)||payload.totalDays<=0
  ||typeof payload.totalHours!=='number'||!Number.isFinite(payload.totalHours)||payload.totalHours<0||payload.submittedOn!==row.submittedOn
  ||!Array.isArray(payload.dates)||!payload.dates.every(date=>typeof date==='string')||JSON.stringify([...payload.dates].sort())!==JSON.stringify(lines.map(line=>line.workedDate)))return null;
 const currentTotalDays=Number(row.totalDays),currentTotalHours=Number(row.totalHours);
 if(!Number.isFinite(currentTotalDays)||currentTotalDays<=0||!Number.isFinite(currentTotalHours)||currentTotalHours<0)return null;
 // Approval deliberately re-derives and writes the credit totals. The immutable original submitted
 // event owns the requested projection; the current header owns today's stored approved totals.
 // Pending/rejected/cancelled requests have no native repricing transition and still must agree.
 if(row.status!=='approved'&&(payload.totalDays!==currentTotalDays||payload.totalHours!==currentTotalHours))return null;
 return {requestId:row.id,submittedEventId:event.id,employmentId:row.employmentId,currentStatus:row.status,
  submittedTotalDays:payload.totalDays,submittedTotalHours:payload.totalHours,currentTotalDays,currentTotalHours};
}

/**
 * The submit-time First Schedule check.
 *
 * Deliberately a SEPARATE function from the one inside `bankToilCreditTx` rather than a shared helper, and
 * that is worth being explicit about: the accrual-time gate reads the policy row it is already holding and
 * throws the canonical `ToilNotEligibleError` / `ToilFirstScheduleConsentRequiredError`. Sharing one
 * implementation would mean the submit path pulling the whole accrual context in just to reuse two
 * comparisons. What must not diverge is the RULE, and the rule is asserted in both places by the same
 * test — a First-Schedule employee refused without the override plus recorded consent, at submit AND at
 * approval.
 */
async function assertFirstScheduleSubmissionAllowedTx(
  tx: Tx,
  p: { employmentId: string; country: string | null; asOf: string; allowFirstScheduleEligible: boolean; consent: boolean; consentPending?: boolean },
): Promise<void> {
  // AI v2 W2: a pending agreement and a given one are exclusive; anything else is a malformed input.
  if (p.consentPending && p.consent) throw new ReplacementRequestInvalidError('The agreement is either given or still to be asked for.');
  const standing = await firstScheduleStandingTx(tx, p);
  if (standing === 'above_ceiling') return; // overtime comp is contractual, no statutory floor to protect
  if (standing === 'unknown') throw new ReplacementRequestNotEligibleError(await creditHeldReasonTx(tx, p.employmentId));
  if (!p.allowFirstScheduleEligible) {
    throw new ReplacementRequestNotEligibleError(
      'Statutory overtime pay applies to you (within the First Schedule), so replacement leave is not permitted under your company’s current policy.',
    );
  }
  // AI v2 W2: preparation only (see SubmitReplacementRequestInput.firstScheduleConsentPending); nothing is written from it.
  if (!p.consent && !p.consentPending) {
    throw new ReplacementRequestNotEligibleError(
      'Statutory overtime pay applies to you (within the First Schedule). Banking time in lieu instead of the statutory cash premium requires your explicit agreement — confirm it to proceed.',
    );
  }
}

export type DecideReplacementRequestResult = {
  status: ReplacementLeaveRequestStatus;
  /** Credits minted (0 on a rejection). */
  granted: number;
  daysCredited: number;
  /** The expiry frozen onto every credit this approval minted — counted from the APPROVAL date. */
  expiresOn?: string;
};

/**
 * Decide a replacement-leave request. On approval, mints ONE credit per worked-date line in the SAME
 * transaction, with the expiry counted from THIS DECISION.
 *
 * `decidedAt` is injected (defaulting to now) for the same reason every other date in this engine is: so
 * the suite can assert an expiry rather than recompute one, and so "the approval instant" is a single
 * value shared by the header, every credit, and the event — rather than three `new Date()` calls that
 * disagree by milliseconds across a midnight boundary.
 */
export async function decideReplacementLeaveRequest(
  ctx: SessionContext,
  p: { requestId: string; decision: 'approved' | 'rejected'; note?: string; decidedAt?: Date },
): Promise<DecideReplacementRequestResult> {
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  p = { requestId: p.requestId, decision: p.decision, note: p.note,
    decidedAt: p.decidedAt ? new Date(p.decidedAt.getTime()) : undefined };
  // The module gate applies to APPROVAL too, because approval is what mints the credit. Rejection is left
  // reachable on purpose — refusing to let an admin clear a pending queue after the module lapses would
  // strand the request, and a rejection grants nothing.
  return withTenant(ctx, async (tx) => {
    const { eventId: _eventId, employmentId: _employmentId, ...result } = await decideReplacementLeaveRequestTx(tx, ctx, p);
    return result;
  });
}

/** decideReplacementLeaveRequest in the caller's transaction (ADR-0151): the Assistant's assigned TOIL
 *  decision commits the decision and its own receipt together. Identical locks, rules and events; also
 *  returns the decision event and the subject employment. */
export async function decideReplacementLeaveRequestTx(
  tx: Tx,
  ctx: SessionContext,
  p: { requestId: string; decision: 'approved' | 'rejected'; note?: string; decidedAt?: Date },
): Promise<DecideReplacementRequestResult & { eventId: string; employmentId: string }> {
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  p = { requestId: p.requestId, decision: p.decision, note: p.note,
    decidedAt: p.decidedAt ? new Date(p.decidedAt.getTime()) : undefined };
  {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    // Approval may create the shared replacement catalogue entry; own the exclusive phase first.
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    const [nominated] = await tx.select({ employmentId: replacementLeaveRequest.employmentId }).from(replacementLeaveRequest)
      .where(eq(replacementLeaveRequest.id, p.requestId)).limit(1);
    if (!nominated) throw new ReplacementRequestInvalidError('Replacement leave request not found.');
    await lockLeaveDependenciesTx(tx, ctx.tenantId, [nominated.employmentId]);
    const [credit] = await tx.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${ctx.tenantId + ':' + nominated.employmentId},0)) as acquired`);
    if (credit?.acquired !== true) throw new LeaveDependencyUnavailable();
    let req: typeof replacementLeaveRequest.$inferSelect | undefined;
    try {
      [req] = await tx.select().from(replacementLeaveRequest).where(eq(replacementLeaveRequest.id, p.requestId))
        .limit(1).for('update', { of: replacementLeaveRequest, noWait: true });
    } catch { throw new LeaveDependencyUnavailable(); }
    if (!req) throw new ReplacementRequestInvalidError('Replacement leave request not found.');
    if (req.employmentId !== nominated.employmentId) throw new LeaveDependencyUnavailable();
    if (req.status !== 'pending') throw new ReplacementRequestNotPendingError();

    // Line-manager-or-admin, with the self-grant ban. The plan is explicit that this is the whole approval
    // model — NOT core/leave-approval-template.ts's multi-level chain.
    await assertCanDecide(tx, ctx, req.employmentId, 'replacement leave request',scopeOf('leave.replacement'));

    const decidedAt = p.decidedAt ?? new Date();

    if (p.decision === 'rejected') {
      await tx
        .update(replacementLeaveRequest)
        .set({ status: 'rejected', decidedAt, decidedByUserId: ctx.userId ?? null, decisionNote: p.note?.trim() || null })
        .where(eq(replacementLeaveRequest.id, p.requestId));
      const eventId = await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'replacement-leave-request',
        aggregateId: p.requestId,
        eventType: 'replacement-leave-request.rejected',
        actor: actorOf(ctx),
        subjectEmploymentId: req.employmentId,
        payload: { note: p.note ?? null },
      }, { returnId: true });
      return { status: 'rejected' as const, granted: 0, daysCredited: 0, eventId, employmentId: req.employmentId };
    }

    // Approving MINTS credits, so the add-on must be live for this half.
    assertModuleEnabled(ctx, 'toil');

    const {granted,daysCredited,creditedMinutes,expiresOn}=await withDelegatedRequestEffectTx(tx,ctx,{id:p.requestId,kind:'replacement_leave',employmentId:req.employmentId},async(effectTx)=>{
    const tx=effectTx;
    let lines: (typeof replacementLeaveRequestDate.$inferSelect)[];
    try {
      lines = await tx.select().from(replacementLeaveRequestDate)
        .where(eq(replacementLeaveRequestDate.requestId, p.requestId))
        .orderBy(replacementLeaveRequestDate.workedDate)
        .for('update', { of: replacementLeaveRequestDate, noWait: true });
    } catch { throw new LeaveDependencyUnavailable(); }
    // cd72cebb: the claim may have waited beside an auto pre-planned overtime plan; the plan is decided first.
    await assertNoUndecidedAutoPlanForDatesTx(tx, req.employmentId, lines.map((line) => line.workedDate));

    let granted = 0;
    let daysCredited = 0;
    /** r336 — the minutes actually banked across both sections, so the header's hours total follows too. */
    let creditedMinutes = 0;
    let expiresOn: string | undefined;
    // 29246f3d stage 2 (owner decision D2): a date whose credit had already expired on approval refuses the whole
    // request, and the sentence names every expired date; the request is approved as a unit or not at all.
    //
    // 29246f3d Point 2 — ATTENDANCE IS READ AGAIN NOW, for every line of a request whose times came from it: what is
    // banked is what attendance shows at this moment, so a correction approved since the request was sent counts and one
    // approved after this does not. A request sent before the change has no marker, `live` is null, and its typed times
    // are used exactly as before.
    const resolved = await resolvePolicyForTx(tx, req.employmentId);
    if (!resolved) throw new ReplacementRequestInvalidError('No employment on record for this request.');
    const rules = resolved.rules;
    const live = (await timesFromAttendanceTx(tx, ctx, p.requestId))
      ? await attendanceLinesForApprovalTx(tx, ctx, { employmentId: req.employmentId, unit: req.unit, lines, rules })
      : null;
    await grantEachOrRefuseExpired(lines, async (line) => {
      const read = live?.get(line.id);
      const typed = live || line.sourceType === 'extended_hours' ? null
        : await typedLineCreditTx(tx, ctx, { employmentId: req.employmentId, unit: req.unit, workedDate: line.workedDate, fromTime: line.fromTime, toTime: line.toTime, rules });
      const days = read?.days ?? Number(line.days ?? 0);
      const minutes = read?.minutes ?? typed?.countedMinutes ?? (line.hours != null ? Math.round(Number(line.hours) * 60) : Math.round(days * STD_DAY_MINUTES));
      const claimStart = read?.claimStart ?? line.fromTime ?? undefined;
      const claimEnd = read?.claimEnd ?? line.toTime ?? undefined;
      // ── r336 cbfa8b0b · THE LINE'S SECTION CHOOSES ITS EXECUTOR ────────────────────────────────────────
      // Section B is not a variant of the self-declared path: it requires the OPPOSITE day fact (an
      // ordinary working day, which `accrueSelfDeclaredToilTx` refuses outright and must keep refusing),
      // and its credit is DERIVED from the live attendance record through r334's tiers rather than taken
      // from what was stored at submission. So it has its own entry point rather than a flag that would
      // turn r299's day-type gate off.
      //
      // The stored `days`/`hours` on a Section B line are NOT read here, deliberately. They are what the
      // employee was shown and what the totals were built from; a corrected clock-out between submission
      // and approval must change the credit, and it does, because `accrueExtendedWorkdayToilTx` re-reads
      // the day. Trusting the stored figure would make the claim line a second owner of the measurement.
      //
      // Either way a refusal (a date banked in the meantime, a First-Schedule employee whose company
      // override was switched off between submission and approval, a roster that moved) rolls the WHOLE
      // approval back — a request is approved as a unit, and a half-granted one would leave the employee
      // unable to tell what they had been given.
      const extendedLine = line.sourceType === 'extended_hours';
      const review=read?.review??await leaveCreditClaimReviewTx(tx,ctx,{employmentId:req.employmentId,workedDate:line.workedDate,claimStart,claimEnd});
      // Mixed classes retain their own dated credit rules regardless of the form's
      // source-date section label. The bank re-reads the whole source and window.
      const datedLine=review.basis==='formula'&&review.datedClassScope!==undefined;
      const banked = extendedLine||datedLine
        ? await accrueExtendedWorkdayToilTx(tx, ctx, {
            employmentId: req.employmentId,
            workedDate: line.workedDate,
            claimStart: claimStart ?? '',
            claimEnd: claimEnd ?? '',
            approvedOn: decidedAt,
            requestedOn: req.submittedOn,
            firstScheduleConsent: req.firstScheduleConsent === true,
          })
        : null;
      // The shared executor: skips the attendance lookup and the rest-day/holiday restriction, KEEPS the
      // double-bank guard, the First Schedule gate, the ledger credit and the register row.
      const res =
        banked ??
        (await accrueSelfDeclaredToilTx(tx, ctx, {
          employmentId: req.employmentId,
          workedDate: line.workedDate,
          // cc6006e7 stage 2: a window is read through the table of the day. A request in hours, and the stored days of a request
          // sent before its times came from attendance, are taken as they were made.
          credit: typed || (read && req.unit === 'day') ? { countedMinutes: minutes } : { declaredDays: days, declaredMinutes: minutes },
          // THE ANCHOR. Not the submission date, not the date worked — the moment of this decision.
          approvedOn: decidedAt,
          // The employee's own request date, so the register can show both without guessing either.
          requestedOn: req.submittedOn,
          firstScheduleConsent: req.firstScheduleConsent === true,
        }));
      await tx
        .update(replacementLeaveRequestDate)
        .set(
          // r336 — a Section B line records WHAT WAS ACTUALLY BANKED, not what was projected at
          // submission. The approval re-reads the attendance row, so a clock-out corrected in between
          // moves the eligible minutes and therefore the credit; writing the re-derived figures back is
          // what stops the line telling an approver one number while the ledger holds another. A
          // Section A line of a request sent before 29246f3d Point 2 has nothing to re-derive and is untouched; every
          // line whose times came from attendance is written back with the window and the credit just banked.
          read
            ? { accrualId: res.accrualId, ...storedAttendanceLine({ ...read, days: res.daysCredited, minutes: banked?.eligibleMinutes ?? minutes }) }
            : banked
            ? {
                accrualId: banked.accrualId,
                days: banked.daysCredited.toFixed(2),
                hours: round2(banked.eligibleMinutes / 60).toFixed(2),
                eligibleMinutes: banked.eligibleMinutes,
                shiftEnd: banked.shiftEnd,
                actualClockOut: banked.actualClockOut,
              }
            : typed
            ? { accrualId: res.accrualId, days: res.daysCredited.toFixed(2), hours: round2(minutes / 60).toFixed(2), eligibleMinutes: minutes }
            : { accrualId: res.accrualId },
        )
        .where(eq(replacementLeaveRequestDate.id, line.id));
      granted += 1;
      daysCredited = round2(daysCredited + res.daysCredited);
      creditedMinutes += banked ? banked.eligibleMinutes : minutes;
      expiresOn = res.expiresOn;
    });

    return {granted,daysCredited,creditedMinutes,expiresOn};
    });

    await tx
      .update(replacementLeaveRequest)
      .set({
        status: 'approved',
        decidedAt,
        decidedByUserId: ctx.userId ?? null,
        decisionNote: p.note?.trim() || null,
        // r336 — the header totals follow the lines for the same reason the lines follow the ledger: after
        // a re-derivation the stored grand total is the only figure left that could disagree with what was
        // credited, and the employee's own Replacement Leave table reads it.
        totalDays: daysCredited.toFixed(2),
        totalHours: round2(creditedMinutes / 60).toFixed(2),
      })
      .where(eq(replacementLeaveRequest.id, p.requestId));

    const eventId = await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'replacement-leave-request',
      aggregateId: p.requestId,
      eventType: 'replacement-leave-request.approved',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { granted, daysCredited, expiresOn, decidedAt: decidedAt.toISOString(), submittedOn: req.submittedOn },
    }, { returnId: true });

    return { status: 'approved' as const, granted, daysCredited, expiresOn, eventId, employmentId: req.employmentId };
  }
}

/**
 * r389 bc3e203d · THE EMPLOYEE WITHDRAWS THEIR OWN PENDING LEAVE CREDIT REQUEST.
 *
 * The status enum has carried 'cancelled' since migration 0381 and nothing wrote it until this function. A
 * cancelled request leaves the approver's list because that list reads `status = 'pending'`
 * (`listPendingReplacementLeaveRequests`), and it stops blocking its dates because the double-claim check
 * counts only pending and approved requests (core/credit-ot-overlap.ts BLOCKING_STATUSES).
 *
 * ── RLS IS NOT THE CONTROL HERE, AND THAT WAS VERIFIED RATHER THAN ASSUMED ─────────────────────────────
 * `replacement_leave_request_rls` (migration 0381) is a FOR ALL policy on `app.can_see_employment(employment_id)
 * OR app.can_decide_via_delegation(employment_id)`. It admits an UPDATE by the employee on their own row in ANY
 * status, and by their administrative line manager, a routed delegate and a company administrator on the
 * employee's row. It has no status predicate and no ownership predicate beyond visibility. So the two rules
 * this action exists to keep are enforced HERE, in the statement itself:
 *   1. OWN: the request's employment belongs to the session's person (`employment.person_id = ctx.personId`).
 *      A manager who can see a report's pending request through RLS is refused as "not found", exactly like
 *      a stranger, so the action cannot be used to probe which ids exist.
 *   2. PENDING: the UPDATE carries `status = 'pending'` in its WHERE and must return exactly one row, so a
 *      decision that lands between the read and the write (an approver approving in another tab) wins, and
 *      the employee is told the request has already been decided rather than silently un-approving it.
 * test/r389-leave-credit-history.test.ts drives both, with the manager's refusal as the non-vacuity case: that
 * manager CAN read the row through RLS, so the refusal can only be this guard's.
 *
 * Not gated on the `toil` module: withdrawing grants nothing, and refusing it after the module lapsed would
 * strand a request in the approver's list (the same reasoning `decideReplacementLeaveRequest` gives for
 * leaving rejection reachable).
 */
export async function cancelOwnReplacementLeaveRequest(
  ctx: SessionContext,
  p: { requestId: string },
): Promise<{ requestId: string; status: 'cancelled' }> {
  const notFound = () => new ReplacementRequestInvalidError('Replacement Credit request not found.');
  const personId = ctx.personId;
  if (!personId || !/^[0-9a-f-]{36}$/i.test(p.requestId)) throw notFound();
  return withTenant(ctx, async (tx) => {
    if(!await isOwnPersonTx(tx,ctx))throw notFound();
    const [req] = await tx
      .select({ id: replacementLeaveRequest.id, status: replacementLeaveRequest.status, employmentId: replacementLeaveRequest.employmentId })
      .from(replacementLeaveRequest)
      .innerJoin(employment, eq(employment.id, replacementLeaveRequest.employmentId))
      .where(and(ownPersonPredicate(ctx),eq(replacementLeaveRequest.id, p.requestId), eq(employment.personId, personId)))
      .limit(1);
    if (!req) throw notFound();
    if (req.status !== 'pending') {
      throw new ReplacementRequestNotPendingError('Only a pending Replacement Credit request can be cancelled. This one has already been decided or cancelled.');
    }
    const updated = await tx
      .update(replacementLeaveRequest)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(
        and(
          ownPersonPredicate(ctx),
          eq(replacementLeaveRequest.id, req.id),
          eq(replacementLeaveRequest.employmentId, req.employmentId),
          eq(replacementLeaveRequest.status, 'pending'),
        ),
      )
      .returning({ id: replacementLeaveRequest.id });
    if (updated.length !== 1) {
      throw new ReplacementRequestNotPendingError('Only a pending Replacement Credit request can be cancelled. This one has already been decided or cancelled.');
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'replacement-leave-request',
      aggregateId: req.id,
      eventType: 'replacement-leave-request.cancelled',
      actor: actorOf(ctx),
      subjectEmploymentId: req.employmentId,
      payload: { by: 'employee' },
    });
    return { requestId: req.id, status: 'cancelled' as const };
  });
}

/**
 * 5ff7daff · THE APPROVER'S QUEUE — one pending replacement-leave request per row, with the employee's
 * name and every worked-date line.
 *
 * WHY THIS DID NOT EXIST UNTIL NOW, which is the whole defect this round fixes. `decideReplacementLeaveRequest`
 * above was written, tested and deployed with NO CALLER: no screen anywhere reached it, so a request could
 * be submitted and then simply sat, seen by nobody. Production had 0 rows in `toil_accrual`,
 * `replacement_leave_request` and `replacement_leave_request_date` for exactly that reason — the employee's
 * half worked, and the manager's half did not exist. A unit test of either half passes throughout; the
 * missing thing was the EDGE between them (AGENTS.md rule 17), which is why this round also adds a
 * source-shape guard that /approvals mounts the section and posts to the decide action.
 *
 * SCOPED LIKE ITS SIBLINGS. `companyIds` is the same reporting-line scope /approvals already computes for
 * leave, corrections and travel, and RLS remains the row-visibility authority beneath it. The SELF-GRANT
 * BAN is NOT applied here: `assertCanDecide` refuses the viewer's own request at decide time, and the
 * approvals page renders it (like the leave queue does) with the buttons replaced by "Your request" — a row
 * hidden from its own subject reads as a lost request, which is the failure this whole round is about.
 */
/**
 * r336 · the one place a stored claim line becomes the view both screens render. A second copy of this
 * mapping is how the approver's queue and the employee's own list would start describing the same row
 * differently — the exact split 5ff7daff's header records for the approve path itself.
 */
function claimLineView(l: {
  workedDate: string;
  days: string | null;
  fromTime: string | null;
  toTime: string | null;
  hours: string | null;
  sourceType: ReplacementClaimSourceType | null;
  workedDayKind: ToilWorkedDayKind | null;
  shiftEnd: string | null;
  actualClockOut: string | null;
  eligibleMinutes: number | null;
}): ReplacementClaimLineView {
  return {
    workedDate: l.workedDate,
    days: l.days != null ? Number(l.days) : null,
    fromTime: l.fromTime ?? null,
    toTime: l.toTime ?? null,
    hours: l.hours != null ? Number(l.hours) : null,
    sourceType: l.sourceType ?? LEGACY_CLAIM_SOURCE_TYPE,
    workedDayKind: l.workedDayKind ?? null,
    shiftEnd: l.shiftEnd ?? null,
    actualClockOut: l.actualClockOut ?? null,
    eligibleMinutes: l.eligibleMinutes ?? null,
  };
}

const OWN_REPLACEMENT_REQUEST_ORDER = [desc(replacementLeaveRequest.submittedOn), desc(replacementLeaveRequest.createdAt)];
const OWN_REPLACEMENT_CHECKLIST_FIELDS = { id: replacementLeaveRequest.id, status: replacementLeaveRequest.status, submittedOn: replacementLeaveRequest.submittedOn };
const OWN_REPLACEMENT_LINE_CHECKLIST_FIELDS = { requestId: replacementLeaveRequestDate.requestId, workedDate: replacementLeaveRequestDate.workedDate };
/** listReplacementLeaveRequests in the one-statement Before payroll read (core/pre-salary/before-payroll-bundle.ts): the
 * same requests and lines (the owner's predicates and orders) with the fields the checklist reads. No figure is read. */
export function ownReplacementChecklistBundleSql(employmentId: string) {
  return sql`jsonb_build_object('heads',${jsonRowsSql({ row: jsonFieldsSql(OWN_REPLACEMENT_CHECKLIST_FIELDS), from: sql`${replacementLeaveRequest}`,
    where: eq(replacementLeaveRequest.employmentId, employmentId), order: sql.join(OWN_REPLACEMENT_REQUEST_ORDER, sql`, `) })},
   'lines',${jsonRowsSql({ row: jsonFieldsSql(OWN_REPLACEMENT_LINE_CHECKLIST_FIELDS), from: sql`${replacementLeaveRequestDate}`,
    where: inArray(replacementLeaveRequestDate.requestId, sql`(select ${replacementLeaveRequest.id} from ${replacementLeaveRequest} where ${eq(replacementLeaveRequest.employmentId, employmentId)})`),
    order: sql`${replacementLeaveRequestDate.workedDate}` })})`;
}
export type OwnReplacementChecklistRow = Pick<ReplacementRequestRow, 'id' | 'status' | 'submittedOn'> & { dates: { workedDate: string }[] };
/** The owner's requests in its order, each with its lines' worked dates in the lines' order. */
export function ownReplacementChecklistFromBundle(value: unknown): OwnReplacementChecklistRow[] {
  const raw = value as { heads: unknown; lines: unknown };
  // Non-null columns of the owner's own selects: each decoded row has the owner's own types.
  const heads = decodeJsonFieldRows(OWN_REPLACEMENT_CHECKLIST_FIELDS, raw.heads) as Pick<ReplacementRequestRow, 'id' | 'status' | 'submittedOn'>[],
    lines = decodeJsonFieldRows(OWN_REPLACEMENT_LINE_CHECKLIST_FIELDS, raw.lines) as { requestId: string; workedDate: string }[];
  const byRequest = new Map<string, { workedDate: string }[]>();
  for (const line of lines) { const list = byRequest.get(line.requestId) ?? []; list.push({ workedDate: line.workedDate }); byRequest.set(line.requestId, list); }
  return heads.map((head) => ({ id: head.id, status: head.status, submittedOn: head.submittedOn, dates: byRequest.get(head.id) ?? [] }) as OwnReplacementChecklistRow);
}

export type PendingReplacementRequestRow = {
  id: string;
  employmentId: string;
  personId: string;
  employee: string;
  employeeCode: string | null;
  unit: ReplacementLeaveRequestUnit;
  totalDays: number;
  totalHours: number;
  submittedOn: string;
  createdAt: Date;
  reason: string | null;
  dates: ReplacementClaimLineView[];
};

/**
 * r336 cbfa8b0b · ONE CLAIM LINE AS A SCREEN READS IT — the shape both the approver's queue and the
 * employee's own list return.
 *
 * `sourceType` is what the APPROVER needs before anything else: a Section A row is "you worked a rest day,
 * here is the day you are claiming", and a Section B row is "you stayed late on a working day, here is the
 * shift end, the clock-out, the window you claimed and the minutes that earned it". Those are different
 * decisions and the approved plan asks for the credit source to be shown per row rather than inferred from
 * whether a time happens to be filled in — which is not inferable anyway, because an Hour-unit Section A
 * claim also carries times.
 *
 * NULL `sourceType` is a line written before r336. It is mapped to `LEGACY_CLAIM_SOURCE_TYPE` on the way
 * out rather than left null, so no screen has to carry a third case that means the same as the first.
 */
export type ReplacementClaimLineView = {
  claimReview?:LeaveCreditClaimReview;
  workedDate: string;
  days: number | null;
  fromTime: string | null;
  toTime: string | null;
  hours: number | null;
  sourceType: ReplacementClaimSourceType;
  workedDayKind: ToilWorkedDayKind | null;
  shiftEnd: string | null;
  actualClockOut: string | null;
  eligibleMinutes: number | null;
};

// The full review page loads priced detail; assigned-work metadata has its own bounded projection.
function pendingReplacementHeads(tx: Tx, opts: { companyIds?: string[];requestId?:string }) {
  return tx
      .select({
        id: replacementLeaveRequest.id,
        employmentId: replacementLeaveRequest.employmentId,
        personId: sql<string>`approval_subject.person_id`,
        employee: sql<string>`approval_subject.employee`,
        employeeCode: sql<string|null>`approval_subject.employee_code`, // Employee ID left-of-name (feedback 38668d9b)
        companyId: sql<string>`approval_subject.company_id`,
        unit: replacementLeaveRequest.unit,
        totalDays: replacementLeaveRequest.totalDays,
        totalHours: replacementLeaveRequest.totalHours,
        submittedOn: replacementLeaveRequest.submittedOn,
        createdAt: replacementLeaveRequest.createdAt,
        reason: replacementLeaveRequest.reason,
      })
      .from(replacementLeaveRequest)
      .innerJoin(sql`LATERAL app.delegated_approval_subject(${replacementLeaveRequest.employmentId},'leave','leave.replacement') AS approval_subject`,sql`true`)
      .where(
        and(
          eq(replacementLeaveRequest.status, 'pending'),
          opts.requestId?eq(replacementLeaveRequest.id,opts.requestId):undefined,
          opts.companyIds===undefined?undefined:sql`approval_subject.company_id = ANY(ARRAY[${sql.join(opts.companyIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`,
        ),
      )
      .orderBy(desc(replacementLeaveRequest.createdAt))
      .limit(200);
}

/** listPendingReplacementLeaveTasks' candidate statement, shared with the one-statement Home task read. */
function pendingReplacementLeaveCandidatesSql(ctx:SessionContext,opts:{companyIds?:string[]}){
  return sql`
   with headers as materialized (
    select id,employment_id,created_at from public.replacement_leave_request
    where tenant_id=${ctx.tenantId}::uuid and status='pending'
   ), subjects as (
    select distinct employment_id from headers
   ), numbered as (
    select employment_id,(row_number() over(order by employment_id)-1)/1000 as bucket from subjects
   ), batches as (
    select array_agg(employment_id order by employment_id) as ids from numbered group by bucket
   ), labels as materialized (
    select label.* from batches
    cross join lateral app.delegated_approval_subjects(batches.ids,'leave','leave.replacement') label
    where not app.is_self_person(label.person_id)
      and ${opts.companyIds===undefined?sql`true`:sql`label.company_id=ANY(ARRAY[${sql.join(opts.companyIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`}
   )
   select headers.id,headers.employment_id as "employmentId",labels.person_id as "personId",
    labels.employee,headers.created_at as "createdAt",labels.company_id as "companyId"
   from headers join labels using(employment_id)
   order by headers.created_at desc,headers.id
  `;
}
export function listPendingReplacementLeaveTasks(ctx:SessionContext,opts:{companyIds?:string[]}={}):Promise<{id:string;personId:string;employee:string|null;createdAt:Date}[]>{
 return withTenant(ctx,async tx=>{
  await assertAssignedWorkPrincipalTx(tx,ctx);
  const rows=await tx.execute<{id:string;employmentId:string;personId:string;employee:string|null;createdAt:Date|string}>(pendingReplacementLeaveCandidatesSql(ctx,opts));
  const {allowed}=await decisionEmploymentAuthorityTx(tx,ctx,rows.map(row=>row.employmentId),scopeOf('leave.replacement'));
  return rows.filter(row=>allowed.has(row.employmentId)).map(({id,personId,employee,createdAt})=>{
   const timestamp=createdAt instanceof Date?createdAt:replacementLeaveRequest.createdAt.mapFromDriverValue(createdAt);
   if(!(timestamp instanceof Date)||!Number.isFinite(timestamp.getTime()))throw new TypeError('Invalid Leave Credit task timestamp');
   return {id,personId,employee,createdAt:timestamp};
  });
 });
}

/** listPendingReplacementLeaveTasks(ctx, {companyIds}) in one statement (core/account-task-bundle.ts): the same
 * candidates in the same order, kept where decisionEmploymentAuthorityTx would allow their subject. */
/** `caller`: what the account task statement reads once about its caller (core/approvals.ts TaskCallerSql), so the
 * decision test does not re-read the subject's employment row. */
export function pendingReplacementLeaveTaskBundleSql(ctx:SessionContext,companyIds?:string[],caller?:TaskCallerSql){
  return sql`(select coalesce(jsonb_agg(jsonb_build_object('id',candidate.id,'personId',candidate."personId",'employee',candidate.employee,
    'createdAt',candidate."createdAt") order by candidate."createdAt" desc,candidate.id),'[]'::jsonb)
   from (${pendingReplacementLeaveCandidatesSql(ctx,{companyIds})}) candidate
   where ${decisionEmploymentAuthoritySql(ctx,sql`candidate."employmentId"`,administersCompanySql(ctx,sql`candidate."companyId"`,caller),scopeOf('leave.replacement'),caller)})`;
}
export function pendingReplacementLeaveTasksFromBundle(value:unknown):{id:string;personId:string;employee:string|null;createdAt:Date}[]{
  return (value as {id:string;personId:string;employee:string|null;createdAt:string}[]).map(({id,personId,employee,createdAt})=>{
   const timestamp=new Date(createdAt);
   if(!Number.isFinite(timestamp.getTime()))throw new TypeError('Invalid Leave Credit task timestamp');
   return {id,personId,employee,createdAt:timestamp};
  });
}

export async function listPendingReplacementLeaveRequests(
  ctx: SessionContext,
  opts: { companyIds?: string[];requestId?:string } = {},
): Promise<PendingReplacementRequestRow[]> {
  /** The lines whose attendance may have changed since the request was sent, or cannot be read by this reader directly. */
  const movedLines = new Set<ReplacementClaimLineView>();
  const pending=await withTenant(ctx, async (tx) => {
    const heads = await pendingReplacementHeads(tx, opts);
    if (heads.length === 0) return [];
    const lines = await tx
      .select()
      .from(replacementLeaveRequestDate)
      .where(inArray(replacementLeaveRequestDate.requestId, heads.map((h) => h.id)))
      .orderBy(replacementLeaveRequestDate.workedDate).limit(5001);
    if(lines.length>5000)throw new ReplacementRequestInvalidError('Narrow the pending Replacement Credit review.');
    // 29246f3d Point 2 — the lines whose stored window may not be what attendance shows to this reader now, in one
    // statement. The loop below reads each of them again, so one too many costs a read and one too few shows the approver
    // a credit the approval will not grant. A line typed before the change can be selected too; the loop asks each
    // request which rule it was sent under, and a typed one keeps its times.
    //
    // The condition states what proves a window UNCHANGED, and anything else is selected, a cleared clock included. The
    // clock-out is the end. The start is the clock-in; on a working day it can be the shift end instead, and then the
    // clock-in must still be within the twelve hours up to that end, with the clock-out after the end or past midnight.
    // A later clock-in, or one from the next morning, starts the window itself (`attendanceClaimWindow`). A night shift
    // ends earlier in the day than it starts, so a clock-in at its start is outside those hours and is read again too.
    const clock = (column: AnyPgColumn) => sql`date_trunc('minute', ${column}::interval)`;
    const from = clock(replacementLeaveRequestDate.fromTime), to = clock(replacementLeaveRequestDate.toTime);
    const shiftEnd = clock(replacementLeaveRequestDate.shiftEnd), clockIn = clock(attendance.checkInAt);
    const moved = await tx
      .select({ id: replacementLeaveRequestDate.id })
      .from(replacementLeaveRequestDate)
      .leftJoin(attendance, and(eq(attendance.tenantId, replacementLeaveRequestDate.tenantId),
        eq(attendance.employmentId, replacementLeaveRequestDate.subjectEmploymentId),
        eq(attendance.attendanceDate, replacementLeaveRequestDate.workedDate)))
      .where(and(
        inArray(replacementLeaveRequestDate.requestId, heads.map((h) => h.id)),
        isNotNull(replacementLeaveRequestDate.actualClockOut),
        sql`(${to} = ${clock(attendance.checkOutAt)} and (${from} = ${clockIn}
          or ${replacementLeaveRequestDate.sourceType} = 'extended_hours' and ${from} = ${shiftEnd}
            and ${clockIn} between ${shiftEnd} - interval '12 hours' and ${shiftEnd}
            and (${to} > ${shiftEnd} or ${to} < ${clockIn}))) is not true`,
      ));
    const movedIds = new Set(moved.map((l) => l.id));
    // cc6006e7 stage 2 — and the lines whose stored days are not what the company's tables give the stored window now: the
    // tables of every company in the list, read once, and the calculation in memory. A line whose credit was limited by the
    // recorded overtime can be named here as well, which costs the loop one read and changes nothing.
    const rulesOf = await replacementCreditRulesTx(tx, heads.map((h) => h.companyId));
    const headOf = new Map(heads.map((h) => [h.id, h]));
    const convertedAnew = (l: (typeof lines)[number]) => {
      const head = headOf.get(l.requestId)!;
      return head.unit === 'day' && l.fromTime !== null && l.toTime !== null && leaveCreditWindowCredit({
        workedDate: l.workedDate, dayType: l.sourceType === 'extended_hours' ? 'workday' : (l.workedDayKind ?? 'rest_day'),
        claimStart: l.fromTime, claimEnd: l.toTime, shiftEnd: l.shiftEnd, actualClockOut: l.actualClockOut, tiers: rulesOf.get(head.companyId)!,
      }).days !== Number(l.days ?? 0);
    };
    const byRequest = new Map<string, ReplacementClaimLineView[]>();
    for (const l of lines) {
      const arr = byRequest.get(l.requestId) ?? [];
      const view = claimLineView(l);
      if (movedIds.has(l.id) || convertedAnew(l)) movedLines.add(view);
      arr.push(view);
      byRequest.set(l.requestId, arr);
    }
    return heads.map(({ companyId: _companyId, ...h }) => ({
      ...h,
      totalDays: Number(h.totalDays),
      totalHours: Number(h.totalHours),
      reason: h.reason ?? null,
      dates: byRequest.get(h.id) ?? [],
    }));
  });
  const lineCount=pending.reduce((count,request)=>count+request.dates.length,0);
  if(lineCount>5000)throw new ReplacementRequestInvalidError('Narrow the pending Replacement Credit review.');
  const exactReviews=new Map<string,LeaveCreditClaimReview>(),legacyDays=new Set<string>();
  // Explicit concurrency bound = 1. No Promise.all or queued per-line pool transactions.
  // Cache only owner-proven results; the adapter's legacy early exit never evaluates a formula.
  for(const request of pending){
    const shown=JSON.stringify(request.dates.map(line=>[line.days,line.hours]));
    for(const line of request.dates){
    const dayKey=JSON.stringify([request.employmentId,line.workedDate]);
    const key=JSON.stringify([request.id,line.workedDate,line.fromTime,line.toTime]);
    const moved=movedLines.has(line);
    let review=moved?undefined:exactReviews.get(key);
    if(!review){
      review=!moved&&legacyDays.has(dayKey)?{basis:'legacy'}:await withTenant(ctx,tx=>withDelegatedRequestEffectTx(tx,ctx,{id:request.id,kind:'replacement_leave',employmentId:request.employmentId},effectTx=>pendingLineReviewTx(effectTx,ctx,request,line,moved)));
      exactReviews.set(key,review);if(review.basis==='legacy')legacyDays.add(dayKey);
    }
    const routeMismatch=review.basis==='formula'&&((line.sourceType==='extended_hours')!==(review.workedDayKind==='workday'));
    line.claimReview=review.basis==='formula'&&(routeMismatch||line.workedDayKind!==null&&review.workedDayKind!==line.workedDayKind)?{basis:'unavailable',reason:'stale'}:review;
    }
    if(JSON.stringify(request.dates.map(line=>[line.days,line.hours]))!==shown){
      request.totalDays=round2(request.dates.reduce((sum,line)=>sum+(line.days??0),0));
      request.totalHours=round2(request.dates.reduce((sum,line)=>sum+(line.hours??0),0));
    }
  }
  return pending;
}

/**
 * 29246f3d Point 2 · ONE PENDING LINE AS ITS APPROVAL WOULD READ IT NOW. The stored window is reviewed as before, and a
 * line whose attendance is unchanged needs nothing more. When attendance has changed since the request was sent, or the
 * recorded overtime proves fewer minutes than the clocks span, an attendance-timed line is read again and its figures
 * replaced, so the approver is not shown one credit and grants another. The same when the tables give the reviewed minutes
 * other days than the line stored (cc6006e7 stage 2). A request sent before the change keeps the review of its typed times,
 * and its stored days unless `typedLineCreditTx` says otherwise.
 */
async function pendingLineReviewTx(
  tx: Tx,
  ctx: SessionContext,
  request: Pick<PendingReplacementRequestRow, 'id' | 'employmentId' | 'unit'>,
  line: ReplacementClaimLineView,
  moved: boolean,
): Promise<LeaveCreditClaimReview> {
  const stored = await leaveCreditClaimReviewTx(tx, ctx, {
    employmentId: request.employmentId, workedDate: line.workedDate, claimStart: line.fromTime ?? undefined, claimEnd: line.toTime ?? undefined,
  });
  const reviewed = stored.basis === 'formula' && stored.status === 'ready' ? stored : null;
  if (!moved && !(stored.basis === 'formula' && stored.reason === 'exceedsBound')
    && !(reviewed && request.unit === 'day' && reviewed.creditDays !== line.days)) return stored;
  const resolved = await resolvePolicyForTx(tx, request.employmentId);
  if (!resolved) return { basis: 'unavailable', reason: 'unavailable' };
  try {
    if (!(await timesFromAttendanceTx(tx, ctx, request.id))) {
      const typed = await typedLineCreditTx(tx, ctx, { ...line, employmentId: request.employmentId, unit: request.unit, rules: resolved.rules });
      if (!typed) return stored;
      const days = reviewed?.creditDays ?? typed.days, minutes = reviewed?.eligibleMinutes ?? typed.countedMinutes;
      Object.assign(line, { days, hours: round2(minutes / 60), eligibleMinutes: minutes });
      return days > 0 ? stored : { basis: 'unavailable', reason: 'stale' };
    }
    const read = await attendanceLineTx(tx, ctx, {
      employmentId: request.employmentId, workedDate: line.workedDate, unit: request.unit, extended: line.sourceType === 'extended_hours',
      day: await extendedHoursDayForEmploymentTx(tx, request.employmentId, line.workedDate, ctx),
      tiers: resolved.rules,
    });
    Object.assign(line, {
      days: read.days, hours: round2(read.minutes / 60), fromTime: read.claimStart, toTime: read.claimEnd,
      shiftEnd: read.shiftEnd, actualClockOut: read.actualClockOut, eligibleMinutes: read.minutes,
    });
    return read.review;
  } catch (e) {
    // The approval would refuse the same date for the same reason. The queue says so and leaves Reject available. With the module
    // switched off since, `stored` already says that nothing can be reviewed, and the line keeps its figures.
    if (e instanceof ModuleNotEnabledError) return stored;
    if (e instanceof ReplacementRequestInvalidError || e instanceof ToilNotEligibleError) return { basis: 'unavailable', reason: 'stale' };
    throw e;
  }
}

export type ReplacementRequestRow = {
  id: string;
  unit: ReplacementLeaveRequestUnit;
  totalDays: number;
  totalHours: number;
  status: ReplacementLeaveRequestStatus;
  submittedOn: string;
  decidedAt: string | null;
  reason: string | null;
  dates: ReplacementClaimLineView[];
};

/** One employee's replacement-leave requests, newest first, with their worked-date lines. */
export async function listReplacementLeaveRequests(
  ctx: SessionContext,
  employmentId: string,
): Promise<ReplacementRequestRow[]> {
  return withTenant(ctx, async (tx) => {
    const heads = await tx
      .select()
      .from(replacementLeaveRequest)
      .where(eq(replacementLeaveRequest.employmentId, employmentId))
      .orderBy(...OWN_REPLACEMENT_REQUEST_ORDER);
    if (heads.length === 0) return [];
    const lines = await tx
      .select()
      .from(replacementLeaveRequestDate)
      .where(inArray(replacementLeaveRequestDate.requestId, heads.map((h) => h.id)))
      .orderBy(replacementLeaveRequestDate.workedDate);
    const byRequest = new Map<string, ReplacementClaimLineView[]>();
    for (const l of lines) {
      const arr = byRequest.get(l.requestId) ?? [];
      arr.push(claimLineView(l));
      byRequest.set(l.requestId, arr);
    }
    return heads.map((h) => ({
      id: h.id,
      unit: h.unit,
      totalDays: Number(h.totalDays),
      totalHours: Number(h.totalHours),
      status: h.status,
      submittedOn: h.submittedOn,
      decidedAt: h.decidedAt ? h.decidedAt.toISOString() : null,
      reason: h.reason ?? null,
      dates: byRequest.get(h.id) ?? [],
    }));
  });
}
