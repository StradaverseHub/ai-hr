'use client';

/** cc6006e7 · a saved choice of who may ask, in words: section 4 of the page and Change history say it the same way. */
import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import type { HistoryChoice, RequestSelectionView } from '@/packs/leave/service';
import { REQUEST_SELECTION_AXES, type RequestSelectionCriteria } from '@/lib/replacement-request-selection';

export function useChoiceText(filterFields: SelectionFilterField[]) {
  const t = useTranslations('admin.replacementCreditConfig');
  return useMemo(() => {
    const labels = new Map(filterFields.map((f) => [f.name, new Map(f.options.map((o) => [o.value, o.label]))]));
    /** "Operations, Engineering; Full-time". A value that left its list is still said to be there. */
    const values = (criteria: RequestSelectionCriteria) =>
      REQUEST_SELECTION_AXES.flatMap((axis) => {
        const chosen = criteria[axis] ?? [];
        return chosen.length ? [chosen.map((v) => labels.get(axis)?.get(v) ?? t('noLongerListed')).join(', ')] : [];
      }).join('; ');
    const matching = (criteria: RequestSelectionCriteria) => {
      const list = values(criteria);
      return list ? t('choiceMatching', { filters: list }) : t('choiceEveryone');
    };
    /** The older kind of choice: filters, people named beside them, or a company list that leaves this company out. */
    const earlier = (v: { criteria: RequestSelectionCriteria; namedCount: number; otherCompanyOnly: boolean; filters: boolean }) =>
      v.otherCompanyOnly || !v.filters
        ? v.namedCount > 0
          ? t('choiceNamed', { count: v.namedCount })
          : v.otherCompanyOnly
            ? t('choiceNobody')
            : matching(v.criteria)
        : v.namedCount > 0
          ? t('choiceMatchingAndNamed', { filters: values(v.criteria) || t('allEmployees'), count: v.namedCount })
          : matching(v.criteria);
    return {
      view: (v: RequestSelectionView) =>
        v.source === 'earlier'
          ? earlier({ ...v, filters: v.mode === 'criteria' })
          : v.mode === 'named'
            ? t('choiceNamed', { count: v.namedCount })
            : matching(v.criteria),
      history: (c: HistoryChoice) =>
        c.mode === 'named'
          ? t('choiceNamed', { count: c.count })
          : c.mode === 'criteria'
            ? matching(c.criteria)
            : earlier({ ...c, filters: Object.keys(c.criteria).length > 0 }),
    };
  }, [t, filterFields]);
}
