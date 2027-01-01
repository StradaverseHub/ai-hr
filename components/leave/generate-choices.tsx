'use client';

/**
 * GENERATE ENTITLEMENT, STEP 3: what the run will be for, in words (board 470dbc9d revision 2): the leave year, the leave types, and
 * how many employees and how they were chosen, with the way back to change them. Nothing is checked beforehand: who fails, and why, is
 * in the result.
 *
 * THE NUMBER BELONGS TO THE CHOICES BESIDE IT, or it is not given. The run does not wait for it.
 */
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { SelectionFailed, type GenerationQuestion, type GenerationSelection } from '@/components/leave/generate-selection';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { criteriaTags, type CriteriaValues } from '@/lib/criteria-values';
import { formatDmy } from '@/lib/date-display';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import { generationMonthKey } from '@/lib/leave-generation-month';

type Opt = { value: string; label: string };

/** Names said of the people picked one by one; the rest are counted. */
const NAMES = 5;

/** One entry for each filter in use, in the order of the form: its name and everything chosen in it. */
function chosenFilters(sections: readonly CriteriaSection[], values: CriteriaValues): { name: string; label: string; values: string }[] {
  const names = new Set(criteriaTags(sections, values).map((tag) => tag.field.name));
  return sections.flatMap((s) =>
    s.fields
      .filter((f) => names.has(f.name))
      .map((f) => {
        const held = values[f.name];
        const shown = Array.isArray(held)
          ? held.map((v) => f.options?.find((o) => o.value === v)?.label ?? v)
          : [f.kind === 'date' ? formatDmy(held) : held];
        return { name: f.name, label: f.label, values: shown.join(', ') };
      }),
  );
}

export function GenerateChoices({
  question,
  untilMonth,
  leaveTypes,
  sections,
  selection,
  picked,
  notRecognised,
  onChange,
}: {
  question: GenerationQuestion;
  /** 790f6fbc — only while a leave type in the run uses Monthly Accrual. */
  untilMonth?: number;
  leaveTypes: readonly Opt[];
  sections: readonly CriteriaSection[];
  selection: GenerationSelection;
  /** The names of the people picked one by one, the pasted ones too. */
  picked: readonly string[];
  /** Pasted Employee IDs nobody has. */
  notRecognised: number;
  /** Goes to the step the employees are chosen in. */
  onChange: () => void;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tSelected = useTranslations('admin.leaveGenerate.selected');
  const tConfirm = useTranslations('admin.leaveGenerate.confirm');
  const locale = useLocale();
  const { year, leaveTypeIds, targetMode } = question;
  const filters = chosenFilters(sections, question.criteria);
  const nobodyPicked = targetMode === 'individual' && question.employmentIds.length === 0;
  const selected = nobodyPicked ? 0 : (selection.known?.selected ?? null);
  const how =
    targetMode === 'tables'
      ? tSelected('byTables')
      : targetMode === 'individual'
        ? [picked.slice(0, NAMES).join(', '), picked.length > NAMES ? t('generateReviewMore', { count: picked.length - NAMES }) : null].filter(Boolean).join(' ')
        : filters.length
          ? filters.map((f) => tConfirm('filter', { label: f.label, values: f.values })).join(' ')
          : t('generateEveryoneWarning');
  const rows: [string, string, ReactNode][] = [
    ['year', tGenerate('year'), <strong key="year" className="font-semibold tabular-nums">{year}</strong>],
    ...(untilMonth === undefined
      ? []
      : ([['month', tGenerate('month.label'), <strong key="month" className="font-semibold">{formatPayPeriodMonth(generationMonthKey(year, untilMonth), locale)}</strong>]] as [string, string, ReactNode][])),
    [
      'types',
      tGenerate('types.label'),
      <strong key="types" className="font-semibold">
        {leaveTypeIds.length ? leaveTypeIds.map((id) => leaveTypes.find((o) => o.value === id)?.label ?? id).join(', ') : t('generateReviewAllTypes')}
      </strong>,
    ],
    [
      'employees',
      tConfirm('employees'),
      <span key="employees" className="block space-y-1">
        <span className="block">
          {/* The number's place is as tall while it is read. */}
          {selected !== null ? (
            <strong className="font-semibold" data-figure="selected">{tConfirm('count', { count: selected })}</strong>
          ) : selection.failed ? (
            <SelectionFailed onRetry={selection.list.refresh} />
          ) : (
            <span role="status" className="text-muted-foreground">{t('adjustmentsMatchedPending')}</span>
          )}{' '}
          <span className="text-muted-foreground">{how}</span>{' '}
          <button type="button" onClick={onChange} className="font-medium text-primary underline underline-offset-4 hover:no-underline">
            {tConfirm('change')}
          </button>
        </span>
        {notRecognised > 0 ? <span className="block text-destructive">{tGenerate('who.notRecognised', { count: notRecognised })}</span> : null}
      </span>,
    ],
  ];
  return (
    <dl data-testid="generate-choices" className="divide-y divide-border rounded-lg border border-border text-sm">
      {rows.map(([key, label, value]) => (
        <div key={key} data-choice={key} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
