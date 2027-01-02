import 'server-only';
/**
 * 10581fd1 (owner-approved plan) — BASIC INFORMATION, LEAVE POLICY AND APPLICATION RULES OF ONE LEAVE TYPE, READY TO DRAW.
 *
 * The three steps are opened without another request, so they are drawn from one read (core/leave-type-screen.ts), and this is the one
 * mapping of the leave type's columns to what their cards show (leave-type-tabs.tsx). Every fact about the type itself (whether it may
 * earn over the year, why it can never be No Balance, whether it is the Annual Leave) is decided here by the engine's own predicates
 * and handed over as plain data, never derived again in the browser.
 *
 * `drawn` goes back with a Save, which refuses a section somebody else changed meanwhile; `at` is when this read began, so the screen
 * can tell an older drawing from what it has saved since.
 *
 * Guard: the page's `requireAdmin()`; the session is the caller's.
 */
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
import { countryPacks } from '@/localization/registry';
// r288, r299, 54667f1a — what the Earning Method card is decided on: the earned-method family, the ONE predicate for
// "is this the Annual Leave", and the owner of "may this type earn over the year" (lib/leave-earning.ts). Asked on the
// SERVER and handed across as plain data — the editor is a client island and the engine module pulls the
// database in.
import { EARNED_METHODS, eventCycleRefusedFor, isEarnedAccrualType, isEarnedMethod } from '@/core/leave';
import type { LeaveRoundingMethod, RoundingBand } from '@/core/leave-compute';
import { noBalanceRefusal } from '@/core/leave-no-balance';
import { activeEmergencyTypeOf, normalizeLeaveOverrideRules, offersEmergencyLeave } from '@/core/leave-override';
import { leaveTypeHasProration } from '@/core/leave-type-proration';
import { leaveTypeScheduleView } from '@/core/leave-type-schedule';
import { leaveTypeScreenSettings } from '@/core/leave-type-screen';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import type { SessionContext } from '@/db/client';
import { replacesAnnualLeaveRefusedFor } from '@/lib/leave-annual-replacement';
import { entitlementTableHref } from '@/lib/leave-configuration-tabs';
import { earningNeedsConfirming, earningNotInUse, earningRefusedFor } from '@/lib/leave-earning';
import { leaveTypeHasNoBalance } from '@/lib/leave-entitlement-type';
import { scheduleHidden } from '@/lib/leave-schedule';
import { annualLeaveTypeOf, leaveTypeIs } from '@/lib/leave-type-role';
import { followsReplacementCredit } from '@/packs/leave/service';
import { setLeaveTypeRulesAction, updateLeaveTypeAction } from '../../actions';
import { approvalWorkflowOf } from './approval-workflow-data';
import { SavedConditionsLine, savedConditions } from './eligibility-conditions';
import type { ReplacementLeaveCardData } from './follow-replacement-credit';
import { checkFollowReplacementCreditAction, checkLeaveTypeWorkflowAction, checkNoBalanceAction } from './leave-type-check-actions';
import { replacementSetupOf } from './leave-type-identity';
import { noBalanceRefusalText } from './leave-type-refusals';
import type { SettingsDraw } from './leave-type-screen';
import type { LeaveTypeTabsData } from './leave-type-tabs';

/** 2bea4d8e — what the law gives for each event, for Maternity and Paternity Leave: the country pack's figures, for information. */
function eventLegalFigure(type: { role?: string | null; code: string }): LeaveTypeTabsData['eventLegal'] {
  const use = (['maternity', 'paternity'] as const).find((role) => leaveTypeIs(type, role));
  if (!use) return null;
  const given = countryPacks().map((pack) => pack.leave.entitlementPerEvent(use.toUpperCase())).find((figure) => figure !== null);
  if (!given) return null;
  if (use === 'maternity') return { use, days: given.days };
  return given.maxEvents === null ? null : { use, days: given.days, times: given.maxEvents };
}

/** Null when the leave type is gone by the time it is read. */
export async function leaveTypeSettingsDraw(s: SessionContext, type: LeaveTypeScreenIdentity): Promise<SettingsDraw | null> {
  const at = Date.now();
  // `types` is every leave type: the settings of this one name the others (which one is the active Annual Leave, whether there is an
  // active Emergency Leave to offer).
  const [read, setup] = await Promise.all([leaveTypeScreenSettings(s, { leaveTypeId: type.id }), replacementSetupOf(type)]);
  if (!read) return null;
  const { type: lt, types, rule } = read;
  const t = await getTranslations('admin.leave');

  /** The engine's earned-method family, handed over verbatim rather than respelled in the editor. */
  const earnedMethods = [...EARNED_METHODS];

  // ea12f4c1 — Entitlement Type, on Basic Information. Why this leave type can never be No Balance, by the rule the save asks;
  // and, for one that is, its saved conditions in words.
  const noBalance = leaveTypeHasNoBalance(lt);
  const refusal = noBalance ? null : noBalanceRefusal(lt, types.filter((x) => x.balanceSourceTypeId === lt.id).map((x) => x.name));
  const noBalanceRefused = refusal ? await noBalanceRefusalText(refusal) : null;
  const conditions = read.profileOptions ? await savedConditions(lt, read.profileOptions) : [];

  // b3a88b4c — "Follow RL Credit", and whether Replacement Leave still has settings of its own to show; null for any other
  // type. A setting that still acts is shown whatever the box says: a table that gives days, an earning method that keeps
  // the type from being made active, a negative balance the application check still uses.
  const ownTables = !!setup && setup.tables.length > 0;
  const replacement: ReplacementLeaveCardData | null = setup && {
    follows: setup.follows,
    inUse: setup.inUse,
    companies: setup.companies,
    tables: setup.tables.map((x) => ({ ...x, href: entitlementTableHref(lt.id, x.lineageId) })),
    configurationHref: leaveConfigScreenHref('leaveCreditRules'),
    shows: {
      tables: ownTables,
      earning: ownTables || (!setup.follows && isEarnedMethod(lt.accrualMethod)),
      negativeBalance: ownTables || lt.allowNegativeBalance === true,
    },
  };

  // ba72bef2 — the Approval section's one field: the workflows the leave type can choose, its own choice, and whether this
  // administrator may change it.
  const approvalWorkflow = await approvalWorkflowOf(s, lt, rule.approvalTemplateId, read.workflows);
  // dea9ee30, 80f9d462 — the Automatic Entitlement Scheduler with Allow proration, on Leave Policy. Not drawn for a type without days
  // of its own (No Balance, from credits, from another type's balance), except to turn off a schedule that is still on.
  const ownDays = leaveTypeHasProration(s, lt);
  const scheduleView = leaveTypeScheduleView(s, lt, rule.schedule);
  const schedule = scheduleView && (scheduleView.enabled || (ownDays && !scheduleHidden(scheduleView.block))) ? scheduleView : null;
  const proration = ownDays ? rule.proration : null;
  // 10b59703, r281 (09386e29) — Run Earned Accrual works across employees, so it is a page of its own in the menu; Leave Policy keeps
  // one line that leads there, resolved through the map so the two cannot name different places.
  const accrualPointer = (
    <p className="border-t border-border pt-3 text-xs text-muted-foreground">
      <Link href={leaveConfigScreenHref('earnedAccrual')} className="font-medium text-primary hover:underline">
        {t('entitlementStep.accrualMovedPointer')} →
      </Link>
    </p>
  );
  // 54667f1a — the Emergency Leave type a short-notice application can be offered as; from the read above, so no other query.
  const emergencyType = activeEmergencyTypeOf(types);

  const data: LeaveTypeTabsData = {
    id: lt.id,
    name: lt.name,
    code: lt.code,
    description: lt.description ?? null,
    paid: lt.paid,
    entitlementType: noBalance ? 'none' : 'balance',
    noBalanceRefused,
    requiresDocument: lt.requiresDocument,
    mandatoryAfterDays: lt.mandatoryAfterDays ?? null,
    allowedMimeTypes: (lt.allowedMimeTypes as string[] | null) ?? null,
    maxDocBytes: lt.maxDocBytes,
    employeeRemarkRequired: lt.employeeRemarkRequired,
    reasonOptions: rule.reasonOptions,
    hrRemarkRequired: lt.hrRemarkRequired,
    backdatingLimitDays: lt.backdatingLimitDays ?? null,
    // numeric() columns arrive as strings from the driver — Number() them, or the number
    // inputs round-trip a string and the tri-state comparisons in the action misread them.
    maxDaysPerLeaveYear: lt.maxDaysPerLeaveYear == null ? null : Number(lt.maxDaysPerLeaveYear),
    maxDaysPeriod: lt.maxDaysPeriod ?? null,
    maxConsecutiveDays: lt.maxConsecutiveDays == null ? null : Number(lt.maxConsecutiveDays),
    maxConsecutiveUnit:
      lt.maxConsecutiveUnit === 'working_days' || lt.maxConsecutiveUnit === 'calendar_days'
        ? lt.maxConsecutiveUnit
        : null,
    minAdvanceDays: lt.minAdvanceDays ?? null,
    minAdvanceDayType:
      lt.minAdvanceDayType === 'working_days' || lt.minAdvanceDayType === 'calendar_days'
        ? lt.minAdvanceDayType
        : null,
    customMessages: (lt.customMessages as Record<string, string> | null) ?? null,
    dayTypeInclusion: (lt.dayTypeInclusion as Record<string, boolean> | null) ?? null,
    color: lt.color ?? null,
    icon: lt.icon ?? null,
    leaveUnit: lt.leaveUnit ?? 'day',
    yearCycleOverride: lt.yearCycleOverride ?? null,
    // 2e1666ba Part 3 — the Event / Lifetime Quota (NULL unless the cycle is 'event').
    eventDaysPerEvent: lt.eventDaysPerEvent == null ? null : Number(lt.eventDaysPerEvent),
    eventMaxEvents: lt.eventMaxEvents ?? null,
    eventMaxTotalDays: lt.eventMaxTotalDays == null ? null : Number(lt.eventMaxTotalDays),
    // The refusal is the engine's own predicate (role first, then the seeded code).
    eventCycleRefused: eventCycleRefusedFor(lt),
    followsCredit: followsReplacementCredit(lt, s),
    eventLegal: eventLegalFigure(lt),
    role: lt.role ?? null,
    counting: lt.counting,
    // 0a9934e0 stage 1 — the minimum, and the lock on the counting choice once applications exist.
    minDaysPerApplication: rule.minDaysPerApplication == null ? null : Number(rule.minDaysPerApplication),
    // 54667f1a: the durations of a type its minimum does not stand for.
    keptDurations: rule.keptDurations,
    hasApplications: rule.hasApplications,
    // c3d7050f: the half-day shift rule.
    halfShiftFullDeduction: rule.halfShiftFullDeduction,
    // a57a182b: null where the box is not drawn, because the leave type cannot have it.
    replacesAnnualLeave: replacesAnnualLeaveRefusedFor(lt) === null ? rule.replacesAnnualLeave : null,
    perDateApproval: lt.perDateApproval ?? false,
    // 54667f1a: the Emergency Leave box of Minimum Advance Notice, drawn only where the save takes it.
    offersEmergencyLeave:
      emergencyType && !leaveTypeIs(lt, 'emergency') ? offersEmergencyLeave(normalizeLeaveOverrideRules(lt.overrideRules), emergencyType.id) : null,
    allowNegativeBalance: lt.allowNegativeBalance ?? false,
    maxNegativeBalance: lt.maxNegativeBalance == null ? null : Number(lt.maxNegativeBalance),
    allowUnpaidLeave: lt.allowUnpaidLeave ?? false,
    // r301 (83511d3b) — the Cancel Approved Leave card.
    employeeCancelApproved: lt.employeeCancelApproved ?? false,
    cancelNoticeDays: lt.cancelNoticeDays ?? 0,
    cancelAutoApprove: lt.cancelAutoApprove ?? false,
    cancelNotify: lt.cancelNotify ?? false,
    rules: {
      accrualMethod: lt.accrualMethod ?? null,
      accrualDay: lt.accrualDay ?? null,
      // An ISO STRING rather than the Date the column holds: a plain string is unambiguously
      // serialisable across the server/client boundary, and the tabs only ask whether it is null.
      accrualUnconfigured: lt.accrualUnconfigured ? lt.accrualUnconfigured.toISOString() : null,
      carryForwardEnabled: lt.carryForwardEnabled ?? null,
      carryForwardMax: lt.carryForwardMax == null ? null : Number(lt.carryForwardMax),
      carryForwardPercent:
        lt.carryForwardPercent == null ? null : Number(lt.carryForwardPercent),
      carryForwardExpiryMode: (lt.carryForwardExpiryMode as 'date' | 'months' | null) ?? null,
      carryForwardExpiryMonths: lt.carryForwardExpiryMonths ?? null,
      carryForwardExpiryMonth: lt.carryForwardExpiryMonth ?? null,
      carryForwardExpiryDay: lt.carryForwardExpiryDay ?? null,
      carryForwardIncludeEarned: lt.carryForwardIncludeEarned ?? null,
      roundingMethod: (lt.roundingMethod as LeaveRoundingMethod | null) ?? null,
      roundingThreshold: lt.roundingThreshold == null ? null : Number(lt.roundingThreshold),
      // jsonb — a plain array of plain objects, which is the only kind of prop a server
      // component may hand a client one. The editor validates the shape itself.
      roundingBands: (lt.roundingBands as RoundingBand[] | null) ?? null,
      // 845903a3 (r313) — the Entitlement rounding rule, loaded the same way so the editor
      // opens on what is stored rather than on an empty table that a save would then clear.
      entitlementRoundingMethod: (lt.entitlementRoundingMethod as LeaveRoundingMethod | null) ?? null,
      entitlementRoundingThreshold:
        lt.entitlementRoundingThreshold == null ? null : Number(lt.entitlementRoundingThreshold),
      entitlementRoundingBands: (lt.entitlementRoundingBands as RoundingBand[] | null) ?? null,
      maxBalanceDays: lt.maxBalanceDays == null ? null : Number(lt.maxBalanceDays),
    },
  };

  return {
    at,
    drawn: rule.drawn ?? {},
    props: {
      type: data,
      sweep: {
        leaveTypeName: lt.name,
        annualLeave: isEarnedAccrualType(lt),
        earnedMethods,
        refusal: earningRefusedFor(lt),
        needsConfirming: earningNeedsConfirming(lt),
        notInUse: earningNotInUse(lt),
      },
      accrualPointer,
      approvalWorkflow,
      checkWorkflowAction: checkLeaveTypeWorkflowAction,
      leaveReasonsHref: leaveConfigScreenHref('leaveReasons'),
      payItems: read.payItems,
      isAnnualLeave: annualLeaveTypeOf(types)?.id === lt.id,
      replacement,
      schedule,
      proration,
      checkFollowAction: checkFollowReplacementCreditAction,
      conditionsLine: conditions.length > 0 ? await SavedConditionsLine({ conditions }) : null,
      checkNoBalanceAction,
      updateTypeAction: updateLeaveTypeAction,
      setTypeRulesAction: setLeaveTypeRulesAction,
    },
  };
}
