'use client';

/**
 * ef42c78b: the words of Employee Coverage, once, for the list and the panel. A status is always a word with an icon. A
 * selection reads in the picker's own words (lib/entitlement-criteria-summary.ts), its hire date and years of service limits
 * included, as the table list writes it.
 */
import { CircleAlert, CircleCheck, CircleX } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { formatDays, dayPluralCategory } from '@/lib/day-format';
import type { CoverageReason, CoverageStatus } from '@/lib/entitlement-coverage';
import { criteriaLines, isEveryoneCriteria } from '@/lib/entitlement-criteria-summary';

export const STATUS_LOOK = {
  covered: { icon: CircleCheck, badge: 'success', figure: 'text-emerald-600 dark:text-emerald-400' },
  uncovered: { icon: CircleX, badge: 'danger', figure: 'text-red-600 dark:text-red-400' },
  review: { icon: CircleAlert, badge: 'warning', figure: 'text-amber-600 dark:text-amber-400' },
} as const satisfies Record<CoverageStatus, unknown>;

export function CoverageStatusBadge({ status }: { status: CoverageStatus }) {
  const t = useTranslations('admin.entitlementCoverage');
  const { icon: Icon, badge } = STATUS_LOOK[status];
  return (
    <Badge variant={badge} className="gap-1 px-2.5 whitespace-normal! normal-case">
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {t(`status.${status}`)}
    </Badge>
  );
}

export function useCoverageWords(sections: readonly CriteriaSection[]) {
  const t = useTranslations('admin.entitlementCoverage');
  const tTables = useTranslations('admin.entitlementTemplates');
  const locale = useLocale();
  const field = (name: string) => sections.flatMap((s) => s.fields).find((f) => f.name === name);
  /** "Job Grade, Employment Type" */
  const fieldNames = (names: readonly string[]) => names.map((n) => field(n)?.label ?? n).join(', ');
  return {
    field,
    fieldNames,
    employmentType: (value: string | null) =>
      value === null ? t('notRecorded') : (field('employmentTypes')?.options?.find((o) => o.value === value)?.label ?? value),
    years: (years: number) => t('years', { years }),
    days: (days: number) => t('days', { v: formatDays(days), cat: dayPluralCategory(days, locale) }),
    /** One short line under the status. */
    reason: (r: CoverageReason) =>
      r.kind === 'several_tables'
        ? t('reason.severalTables', { tables: r.tables })
        : r.kind === 'no_matching_criteria'
          ? t('reason.noMatch')
          : r.kind === 'taken_out'
            ? t('reason.takenOut')
            : t('reason.missingDetails', { fields: fieldNames(r.fields) }),
    /** "Company: A · B; Job Grade: G5", or that it includes everyone, or that it names its employees. */
    selection: (m: { named: boolean; criteria: Record<string, unknown> | null }) =>
      m.named
        ? tTables('coversNamed')
        : isEveryoneCriteria(m.criteria)
          ? tTables('criteriaEveryone')
          : criteriaLines(m.criteria, sections)
              .map((l) => `${l.label}: ${[l.text, l.hidden > 0 ? tTables('coversMore', { count: l.hidden }) : ''].filter(Boolean).join(' ')}`)
              .join('; '),
  };
}
export type CoverageWords = ReturnType<typeof useCoverageWords>;
