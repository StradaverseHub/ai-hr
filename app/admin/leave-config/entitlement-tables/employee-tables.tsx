'use client';

/**
 * ef42c78b: one employee's entitlement table under every leave type in use, the question the Employee Assignment page answered
 * in its overview table. Used by the employee panel ("Other leave types") and by the look-up across leave types. A row opens
 * that leave type with the same employee and day.
 */
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { employeeEntitlementHref } from '@/lib/leave-configuration-tabs';
import type { EmployeeTables } from './coverage-actions';

/** Leave types whose days come from Replacement Credits, and the page that decides who earns them. */
export type FollowingTypes = { ids: readonly string[]; href: string };

export function EmployeeTablesList({
  rows,
  employmentId,
  asOf,
  following,
}: {
  rows: EmployeeTables['rows'];
  employmentId: string;
  /** Null: today. */
  asOf: string | null;
  following: FollowingTypes;
}) {
  const t = useTranslations('admin.entitlementCoverage');
  return (
    <ul className="divide-y divide-border rounded-md border border-border text-sm" data-testid="employee-tables">
      {rows.map((r) => {
        // Days that come from Replacement Credits use no table, so no table is missing.
        const byCredit = following.ids.includes(r.leaveTypeId);
        return (
          <li key={r.leaveTypeId} className="grid gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" data-testid={`employee-table-${r.leaveTypeId}`}>
            <span className="min-w-0">
              <Link
                href={byCredit ? following.href : employeeEntitlementHref(employmentId, { leaveTypeId: r.leaveTypeId, asOf })}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {r.leaveTypeName}
              </Link>
              {r.eligible ? null : <span className="block text-xs text-muted-foreground">{t('notEligible')}</span>}
            </span>
            <span className="min-w-0">
              {byCredit ? t('fromReplacementCredits') : (r.tableName ?? (r.hasTables ? t('noTableForEmployee') : t('noTablesForType')))}
              {!byCredit && r.via ? (
                <span className="block text-xs text-muted-foreground">
                  {r.via === 'rule' ? t('via.rule', { rule: r.ruleName ?? '' }) : t(`via.${r.via}`)}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
