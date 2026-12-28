import { getTranslations } from 'next-intl/server';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
import { ErrorBanner } from '@/components/ui';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { leaveTypeHealthRows } from '@/core/entitlement-template';
import { listLeaveTypeApplicationRules, listLeaveTypes, type LeaveTypeScreenIdentity } from '@/core/read';
import { hasAnyEligibilityRestriction, isEarnedMethod, type LeaveEligibility } from '@/core/leave';
import { healthLeaveType } from '@/core/leave-config-health-input';
import { leavePolicyFindings } from '@/core/leave-policy-review';
import type { SessionContext } from '@/db/client';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { leaveTypeConfigHealth } from '@/lib/leave-config-health';
import { leaveConfigTabHref, leaveTypeScreenHref, LEAVE_TABLES_HREF } from '@/lib/leave-configuration-tabs';
import { entitlementCoverageSummary, followingWithoutCompany, leaveTypeIs } from '@/packs/leave/service';
import { archiveLeaveTypeAction } from '../../actions';
import { leaveTypeOwnTierRules } from '../../leave/entitlements/templates/entitlement-tier-display';
import { LeaveTypeListScreen } from '../types/leave-type-list-screen';
import { replacementSetupOf } from '../types/leave-type-identity';
import { LeaveTypeScreenHeader } from '../types/leave-type-screen-header';
import { LeaveTypeStepLinks } from '../types/leave-type-steps';
import { LeavePolicyReview, type LeavePolicyReviewData } from './policy-review';
import { reviewHealthWarnings } from './review-health';

/**
 * 4a310717 — REVIEW & ACTIVATE, A PAGE OF ITS OWN (`/admin/leave-config/types?view=review&leaveType=<id>`), opened from the
 * link beside the leave type's name and from Next on the last step. It was the last section of Leave Policy (9fc1a7ab).
 *
 * It reads what the four steps hold and shows a short summary of each with one Edit link; it edits nothing itself. The
 * checks are core/leave-policy-review.ts's, unchanged. The employee figures are Employee Coverage's own summary (ef42c78b),
 * so this page and the Entitlement Table step cannot count differently. What those checks do not say about the tables (an
 * employee selection that ended or ends soon, a table nobody is selected for, job grades without a table, a maximum balance
 * of 0) comes from the derivation behind Leave Balance Health (./review-health.ts), for an inactive leave type too.
 *
 * Guard: the leave types page's `requireAdmin()` (../types/page.tsx) runs before this is drawn, on the same leaveConfig
 * permission as the four steps. "Make active" asks both again in its own action.
 */
export async function LeaveTypeReviewScreen({
  s,
  type,
  error,
}: {
  s: SessionContext;
  type: LeaveTypeScreenIdentity;
  error?: string;
}) {
  const today = todayInKualaLumpur();
  const setup = await replacementSetupOf(type);
  // Days per event, or days from Replacement Credits: there is no table to receive, so nobody is counted.
  const fromTables = !type.eventCycle && (setup == null || setup.tables.length > 0);
  const [types, applicationRules, rows, noCompanyUsesReplacementCredit, coverage] = await Promise.all([
    listLeaveTypes(s, { includeArchived: true }),
    listLeaveTypeApplicationRules(s),
    leaveTypeHealthRows(s, { leaveTypeId: type.id }),
    // Reads nothing unless the type follows RL Credit.
    followingWithoutCompany(s, [{ followReplacementCredit: setup?.follows === true }]),
    // One statement. If it cannot be read the page still works: it says the employees could not be counted.
    fromTables
      ? entitlementCoverageSummary(s, { leaveTypeId: type.id, asOf: today }).catch((e: unknown) => {
          console.error('entitlement coverage summary', e);
          return null;
        })
      : null,
  ]);
  const lt = types.find((x) => x.id === type.id);
  if (!lt) return <LeaveTypeListScreen s={s} notFound />;

  const number = (v: unknown) => (v == null ? null : Number(v));
  const minDaysPerApplication = number(applicationRules.find((r) => r.id === lt.id)?.minDaysPerApplication);
  const tables = rows.templates.filter((x) => x.validFrom <= today && (x.validTo == null || x.validTo > today));
  const bands = tables.flatMap((x) => x.serviceBands);
  const range = (values: (number | null)[]) => {
    const known = values.filter((v): v is number => v != null && Number.isFinite(v));
    return known.length > 0 ? { from: Math.min(...known), to: Math.max(...known) } : null;
  };
  const entitledDays = range(bands.map((b) => number(b.days)));
  const follows = setup?.follows === true;
  const ownTables = setup == null || setup.tables.length > 0;
  const allowNegativeBalance = lt.allowNegativeBalance === true;

  const findings = leavePolicyFindings(
    {
      role: lt.role ?? null,
      code: lt.code,
      accrualMethod: lt.accrualMethod ?? null,
      yearCycleOverride: lt.yearCycleOverride ?? null,
      eventDaysPerEvent: number(lt.eventDaysPerEvent),
      accrualUnconfigured: lt.accrualUnconfigured ?? null,
      roundingMethod: lt.roundingMethod ?? null,
      roundingBands: lt.roundingBands ?? null,
      entitlementRoundingMethod: lt.entitlementRoundingMethod ?? null,
      entitlementRoundingBands: lt.entitlementRoundingBands ?? null,
      allowNegativeBalance: lt.allowNegativeBalance ?? null,
      maxNegativeBalance: number(lt.maxNegativeBalance),
      minDaysPerApplication,
      maxConsecutiveDays: number(lt.maxConsecutiveDays),
      maxDaysPerLeaveYear: number(lt.maxDaysPerLeaveYear),
      durations: (lt.durations as string[] | null) ?? null,
      allowUnpaidLeave: lt.allowUnpaidLeave ?? null,
      balanceSourceTypeId: lt.balanceSourceTypeId ?? null,
      overrideRules: lt.overrideRules ?? null,
      followsReplacementCredit: follows,
    },
    {
      daysFromCredits: setup != null,
      tablesInForce: tables.length,
      uncoveredEmployees: coverage?.uncovered ?? 0,
      employeesInTwoTables: coverage?.severalTables ?? 0,
      highestTableDays: entitledDays?.to ?? null,
    },
  );

  // Carry forward and the maximum balance, as the engine reads them: the leave type's own while it has rules of its own,
  // else each table's (entitlement-tier-display.ts, from the engine's own functions).
  const own = leaveTypeOwnTierRules(lt);
  // Days per event come from no table, so nothing is asked of the tables such a leave type still stores.
  const health = type.eventCycle
    ? []
    : reviewHealthWarnings(
        leaveTypeConfigHealth({
          leaveType: { ...healthLeaveType(lt, isModuleEnabledOrFalse(s, 'toil')), noCompanyUsesReplacementCredit },
          templates: rows.templates,
          rules: rows.rules,
          grades: rows.grades,
          today,
        }),
        { tableMaximumsUsed: own == null },
      );
  const data: LeavePolicyReviewData = {
    id: lt.id,
    name: lt.name,
    code: lt.code,
    active: lt.archivedAt == null,
    eligibility: follows
      ? 'replacementCredit'
      : lt.probationEligibility || hasAnyEligibilityRestriction(lt.eligibility as LeaveEligibility | null)
        ? 'conditions'
        : 'everyone',
    yearCycleOverride: lt.yearCycleOverride ?? null,
    eventDaysPerEvent: number(lt.eventDaysPerEvent),
    // Replacement Leave whose days come from credits lists only what still acts on it, as Leave Policy draws only that.
    earning:
      ownTables || (!follows && isEarnedMethod(lt.accrualMethod))
        ? {
            method: lt.accrualMethod ?? null,
            unconfigured: lt.accrualUnconfigured != null,
            entitlementRoundingMethod: lt.entitlementRoundingMethod ?? null,
          }
        : null,
    negativeBalance: ownTables || allowNegativeBalance ? { allowed: allowNegativeBalance, max: number(lt.maxNegativeBalance) } : null,
    balanceSource: ownTables || lt.balanceSourceTypeId != null ? { otherTypeName: type.balanceSourceName } : null,
    // Emergency Leave is applied for after the event: the engine asks no notice of it, whatever is stored.
    minAdvanceDays: leaveTypeIs(type, 'emergency') ? null : (lt.minAdvanceDays ?? null),
    minDaysPerApplication,
    requiresDocument: lt.requiresDocument,
    durations: (lt.durations as string[] | null) ?? null,
    followsReplacementCredit: setup ? follows : null,
    tables: fromTables
      ? {
          inUse: tables.length,
          entitledDays,
          carry: own && !own.carryFromTables ? own.carry : null,
          expiry: { mode: lt.carryForwardExpiryMode ?? null, months: lt.carryForwardExpiryMonths ?? null },
          maxBalance: own
            ? own.maxBalanceDays == null
              ? null
              : { from: own.maxBalanceDays, to: own.maxBalanceDays }
            : range(bands.map((b) => number(b.maxBalanceDays))),
          defaultTable: coverage && {
            state: coverage.defaultTable,
            name: tables.find((x) => x.lineageId === coverage.defaultTableLineageId)?.name ?? null,
          },
          employees: coverage && { receive: coverage.covered + coverage.review, receiveNone: coverage.uncovered },
        }
      : null,
    // The step stays in the bar for these two, with nothing to total: the page says where the days come from.
    daysFrom: type.eventCycle ? 'event' : follows && !fromTables ? 'replacementCredit' : null,
    paid: lt.paid,
    sendToPayroll: lt.sendToPayroll ?? false,
  };

  const t = await getTranslations('admin.leaveConfigMap');
  return (
    <div className="space-y-6 lg:pt-3">
      <LeaveTypeScreenHeader type={type} current="review" />
      <ErrorBanner message={error} />
      <LeavePolicyReview
        data={data}
        findings={findings}
        health={health}
        steps={{
          basic: { name: t('item.leaveTypes'), href: leaveTypeScreenHref(lt.id) },
          policy: { name: t('item.leavePolicy'), href: leaveTypeScreenHref(lt.id, 'policy') },
          tables: { name: t('item.entitlementTables'), href: leaveConfigTabHref(LEAVE_TABLES_HREF, lt.id) },
          payroll: { name: t('item.leavePayrollImpact'), href: leaveTypeScreenHref(lt.id, 'payroll') },
        }}
        replacementCreditHref={leaveConfigScreenHref('leaveCreditRules')}
        activateAction={archiveLeaveTypeAction}
      />
      <LeaveTypeStepLinks type={type} current="review" />
    </div>
  );
}
