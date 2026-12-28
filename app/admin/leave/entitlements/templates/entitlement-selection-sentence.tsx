'use client';

/**
 * 4a310717 — WHO A SELECTION CHOOSES, IN ONE PLAIN SENTENCE, and the limits it has besides the panel's filters. The filters and
 * their values are named by the one summariser of the entitlement screens (lib/entitlement-criteria-summary.ts); this only joins
 * them, in the language of the page. Words only: it is drawn inside a paragraph.
 */
import { Fragment, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { formatDmy } from '@/lib/date-display';
import { summariseOrgCriteria, type CriteriaAxisSummary } from '@/lib/entitlement-criteria-summary';
import type { GroupLimits } from '@/lib/selection-limits';

const bold = (chunks: ReactNode) => <b className="font-semibold">{chunks}</b>;

/** What each limit asks for, in the order the panel shows its filters: "G3, G4 or G5". */
function useLimitWords(fields: SelectionFilterField[], leftWords: (axis: string, count: number) => string) {
  const locale = useLocale();
  // British English writes no comma before the last "or", as the approved wording does.
  const either = new Intl.ListFormat(locale === 'en' ? 'en-GB' : locale, { type: 'disjunction' });
  const place = new Map(fields.map((f, i) => [f.name, i]));
  return (criteria: GroupLimits) =>
    summariseOrgCriteria(criteria, [{ fields }])
      .sort((a, b) => (place.get(a.axis) ?? fields.length) - (place.get(b.axis) ?? fields.length))
      .map((a: CriteriaAxisSummary) => ({
        axis: a.axis,
        label: a.label,
        values: a.scalar !== null ? formatDmy(a.scalar) : either.format([...a.values, ...(a.unresolved ? [leftWords(a.axis, a.unresolved)] : [])]),
      }));
}

export type SelectionSentenceChoice =
  /** `limited`: the group has limits besides these filters, so it is never everybody. */
  | { mode: 'criteria'; criteria: GroupLimits; everyone: boolean; limited: boolean }
  /** `count`: null until it is known. */
  | { mode: 'named'; count: number | null };

export function SelectionSentence({
  choice,
  tableName,
  fields,
  leftWords,
}: {
  choice: SelectionSentenceChoice;
  tableName: string;
  fields: SelectionFilterField[];
  leftWords: (axis: string, count: number) => string;
}) {
  const t = useTranslations('admin.entitlementSelection.panel');
  const words = useLimitWords(fields, leftWords);
  if (choice.mode === 'named') return choice.count === null ? null : <>{t.rich('sentence.named', { count: choice.count, table: tableName, b: bold })}</>;
  const limits = words(choice.criteria);
  if (limits.length === 0) return <>{choice.everyone ? t('sentence.everyone') : choice.limited ? t('sentence.limitedOnly') : t('sentence.nobody')}</>;
  const joined = limits
    .map((l): ReactNode => <Fragment key={l.axis}>{t.rich('sentence.field', { field: l.label, values: l.values, b: bold })}</Fragment>)
    .reduce((before, next) => t.rich('sentence.and', { b: bold, before: () => before, next: () => next }));
  return <>{t.rich('sentence.group', { limits: () => joined })}</>;
}

/** "Also limited by …": what a saved or copied group is limited by that is no filter of the panel. Only Remove takes one off;
 *  without `onRemove` they are only said. */
export function KeptLimits({ kept, fields, onRemove }: { kept: GroupLimits; fields: SelectionFilterField[]; onRemove?: (axis: string) => void }) {
  const t = useTranslations('admin.entitlementSelection.panel');
  const words = useLimitWords(fields, (_, count) => t('noLongerInUse', { count }));
  return (
    <span data-testid="entitlement-selection-kept">
      {t('alsoLimited')}{' '}
      {words(kept).map((l, i) => (
        <Fragment key={l.axis}>
          {i > 0 ? '; ' : ''}
          <span className="font-medium text-foreground">
            {l.label}: {l.values}
          </span>
          {onRemove ? (
            <>
              {' '}
              <button type="button" className="text-primary underline underline-offset-2" aria-label={t('removeLimit', { field: l.label })} onClick={() => onRemove(l.axis)}>
                {t('remove')}
              </button>
            </>
          ) : null}
        </Fragment>
      ))}
    </span>
  );
}
