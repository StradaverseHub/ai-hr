'use client';

/**
 * cc6006e7 · section 3's "View list" and "Select Eligible Employees": the shared panel
 * (components/employee-selection-drawer.tsx) for one company's choice of who may ask for a replacement credit.
 *
 * It opens on the choice in force. An older choice that says "these filters, and also these people" cannot be held by the
 * panel's two options, so it opens on the filters with a note and the number it covers now; nothing is converted until HR
 * presses Save Selection.
 */
import { useCallback, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  EmployeeListDrawer,
  EmployeeSelectionDrawer,
  selectionBtn,
  selectionCriteriaOf,
  type EmployeeSelectionOwner,
  type SelectionFilterField,
} from '@/components/employee-selection-drawer';
import type { RequestSelectionView, SelectionCursor } from '@/packs/leave/service';
import {
  listReplacementRequestEmployeesAction,
  saveReplacementRequestSelectionAction,
  searchReplacementRequestSelectionAction,
} from './actions';

export function RequestSelectionButtons({
  companyId,
  companyName,
  selection,
  mayAsk,
  filterFields,
}: {
  companyId: string;
  companyName: string;
  selection: RequestSelectionView;
  /** Who the choice in force covers today, said in the note about an older choice. */
  mayAsk: number;
  filterFields: SelectionFilterField[];
}) {
  const t = useTranslations('admin.replacementCreditConfig');
  const [open, setOpen] = useState<'select' | 'list' | null>(null);
  const criteria = useMemo(() => selectionCriteriaOf(selection.criteria), [selection.criteria]);
  const { version } = selection;

  const search = useCallback<EmployeeSelectionOwner['search']>(
    (input) => searchReplacementRequestSelectionAction({ companyId, ...input }),
    [companyId],
  );
  const save = useCallback<EmployeeSelectionOwner['save']>(
    (chosen) => saveReplacementRequestSelectionAction({ companyId, version, ...chosen }),
    [companyId, version],
  );
  const fetchPage = useCallback((after: SelectionCursor | null) => listReplacementRequestEmployeesAction({ companyId, after }), [companyId]);

  const note = selection.otherCompanyOnly
    ? t('noteOtherCompany', { count: mayAsk })
    : selection.filtersAndNamed
      ? t('noteFiltersAndNamed', { named: selection.namedCount, count: mayAsk })
      : null;

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-3">
      <button
        type="button"
        className="text-sm text-primary underline underline-offset-4 hover:no-underline"
        onClick={() => setOpen('list')}
        data-testid="replacement-request-view-list"
      >
        {t('viewList')}
      </button>
      <button type="button" className={selectionBtn} onClick={() => setOpen('select')} data-testid="replacement-request-select">
        {t('selectButton')}
      </button>
      {open === 'select' ? (
        <EmployeeSelectionDrawer
          owner={{
            id: `replacement-request-${companyId}`,
            title: t('panelTitle', { company: companyName }),
            mode: selection.mode,
            criteria,
            filterFields,
            note: note ? (
              <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="replacement-request-earlier-note">
                {note}
              </p>
            ) : null,
            rows: 'organisation',
            search,
            save,
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === 'list' ? (
        <EmployeeListDrawer
          title={t('viewListTitle', { company: companyName })}
          emptyText={t('viewListEmpty')}
          rows="organisation"
          fetchPage={fetchPage}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}
