'use server';

/**
 * ef42c78b: what the Employee Coverage list and the employee panel ask, one question each: a page of employees, one
 * employee, every rule checked for that employee, and that employee's table under every leave type.
 *
 * Reads only: nothing here assigns a table. An HR administrator asks, and the administrator's own company access decides who
 * is found (core/entitlement-coverage.ts). Each answers with a value, so the page keeps its place. Measured with
 * `observeStatements` in test/entitlement-coverage-read-budget-ef42c78b.test.ts.
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { isCalendarDate } from '@/lib/calendar-date';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { entitlementTableHref, leaveTypeIdFrom } from '@/lib/leave-configuration-tabs';
import { publicErrorMessage } from '@/lib/public-error';
import { employeeAssignmentOverviewFor, type EmployeeAssignmentRow } from '@/core/read';
import { entitlementExplainFactsFor } from '@/core/entitlement-scheme-view';
import type { EntitlementCoverageDetail, EntitlementCoverageFilter, EntitlementCoveragePage } from '@/lib/entitlement-coverage';
import type { EligibilityNotice } from '@/lib/entitlement-status';
import {
  EntitlementSelectionError,
  eligibilityNoticeFrom,
  entitlementCoverageDetail,
  entitlementCoveragePage,
  explainEntitlementEligibilityFor,
  resolvePastedEmployees,
  type EntitlementWinReason,
} from '@/packs/leave/service';

export type CoverageAnswer<T> = { ok: true; value: T } | { ok: false; error: string };

/** Every rule of the leave type against one employee, and what decided. */
export type CoverageRules = {
  notice: EligibilityNotice;
  winningRuleId: string | null;
  winReason: EntitlementWinReason | null;
  /** The rule the winner is compared with, or null when there was none. */
  runnerUp: string | null;
};

async function answer<T>(ask: () => Promise<T>): Promise<CoverageAnswer<T>> {
  try {
    return { ok: true, value: await ask() };
  } catch (e) {
    // A question that cannot be read (an edited address, a leave type that is gone), in the reader's language.
    if (e instanceof EntitlementSelectionError && e.code === 'invalid') {
      return { ok: false, error: (await getTranslations('admin.entitlementSelection'))('errorInvalid') };
    }
    return { ok: false, error: publicErrorMessage(e) };
  }
}

export async function listEntitlementCoverageAction(input: {
  leaveTypeId: string;
  asOf?: string;
  filter: EntitlementCoverageFilter;
  cursor?: string | null;
}): Promise<CoverageAnswer<EntitlementCoveragePage>> {
  const s = await requireAdmin();
  return answer(() => entitlementCoveragePage(s, input));
}

/** Null: not employed on that day, or not in a company the administrator manages. */
export async function readEntitlementCoverageAction(input: {
  leaveTypeId: string;
  employmentId: string;
  asOf?: string;
}): Promise<CoverageAnswer<EntitlementCoverageDetail | null>> {
  const s = await requireAdmin();
  return answer(() => entitlementCoverageDetail(s, input));
}

export async function explainEntitlementCoverageAction(input: {
  leaveTypeId: string;
  employmentId: string;
  asOf?: string;
}): Promise<CoverageAnswer<CoverageRules | null>> {
  const s = await requireAdmin();
  return answer(async () => {
    // The same reader decides who may be asked about, and checks every id and the date.
    const who = await entitlementCoverageDetail(s, input);
    if (!who) return null;
    const asOf = input.asOf ?? todayInKualaLumpur();
    const explanation = await explainEntitlementEligibilityFor(s, { employmentId: who.employmentId, leaveTypeId: input.leaveTypeId, asOf });
    const winner = explanation.winner;
    /** A rule opens the table it gives, where that table is in force and so on the page. */
    const tableOf = new Map(explanation.rules.filter((r) => r.pointsAtTableInForce).map((r) => [r.ruleLineageId, r.templateLineageId]));
    const facts = winner ? await entitlementExplainFactsFor(s, { employmentId: who.employmentId, asOf, serviceBands: winner.serviceBands }) : null;
    return {
      notice: {
        ...eligibilityNoticeFrom(explanation, {
          href: (rule) => (tableOf.has(rule) ? entitlementTableHref(input.leaveTypeId, tableOf.get(rule)!) : null),
        }),
        gradeName: facts?.gradeName ?? null,
        serviceYears: facts?.serviceYears ?? null,
        winningBand: facts?.band ?? null,
        daysAtService: facts?.daysAtService ?? null,
      },
      winningRuleId: winner?.ruleLineageId ?? null,
      winReason: winner?.winReason ?? null,
      runnerUp: winner?.alsoMatched[0]?.ruleName ?? null,
    };
  });
}

/** One employee and their table under every leave type in use. */
export type EmployeeTables = { employee: { id: string; name: string; employeeCode: string | null }; rows: EmployeeAssignmentRow[] };

/** Null: no such employee in the companies the administrator manages. */
export async function readEmployeeTablesAction(input: { employmentId: string; asOf?: string }): Promise<CoverageAnswer<EmployeeTables | null>> {
  const s = await requireAdmin();
  return answer(async () => {
    const employmentId = leaveTypeIdFrom(input?.employmentId);
    if (!employmentId) return null;
    const asOf = isCalendarDate(input.asOf ?? '') ? input.asOf! : todayInKualaLumpur();
    // The employee picker's own reader decides who may be asked about, and names them.
    const [employee] = (await resolvePastedEmployees(s, employmentId)).employees;
    const rows = employee ? await employeeAssignmentOverviewFor(s, { employmentId: employee.id, asOf }) : null;
    return rows && { employee: { id: employee.id, name: employee.name, employeeCode: employee.employeeCode }, rows };
  });
}
