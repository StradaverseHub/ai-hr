'use client';

/**
 * 16282297 — "Select Eligible Employees" and "View list" for ONE entitlement table: two buttons and the two drawers
 * they open. A reusable island: the table's form on the Entitlement Table step renders it, and the table cards.
 *
 * 4a310717 — the selection has its own panel (./entitlement-selection-drawer.tsx), which shows what saving would do to every
 * table of the leave type. "View list" is the list drawer Replacement Credit Configuration uses too.
 *
 * 10581fd1 — the selection keeps a save of its own (D2). On a leave type's screen it asks HR to save first while another change there
 * is unsaved, and an open panel goes with the step it stands over.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { StepShown, useSaveFirst } from '@/app/admin/leave-config/types/tab-save';
import { EmployeeListDrawer, selectionBtn as btn, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { formatDmy } from '@/lib/date-display';
import type { SelectionCursor } from '@/packs/leave/service';
import { EntitlementSelectionDrawer } from './entitlement-selection-drawer';
import { listEntitlementTableEmployeesAction } from './selection-actions';

export type { SelectionFilterField };

export function EntitlementTableSelection({
  templateLineageId,
  tableName,
  leaveTypeName,
  mode: savedMode,
  criteria: savedCriteria,
  filterFields,
  limitFields = [],
  legacyRuleCount = 0,
  stopped = false,
}: {
  templateLineageId: string;
  tableName: string;
  /** Said under the panel's title. */
  leaveTypeName?: string;
  /** The table's saved selection; null when it has none yet. */
  mode: 'criteria' | 'named' | null;
  criteria: Record<string, unknown> | null;
  filterFields: SelectionFilterField[];
  /** The limits a saved group may have besides the filters, for their names (`selectionLimitFields`). */
  limitFields?: SelectionFilterField[];
  /** More than one rule in force on this table (a legacy shape the save collapses to one). */
  legacyRuleCount?: number;
  /** The table has ended: who is in it can no longer be changed. */
  stopped?: boolean;
}) {
  const t = useTranslations('admin.entitlementSelection');
  const [open, setOpen] = useState<'select' | 'list' | null>(null);
  /** 0daeb440 — what the last save did, said here until the panel opens again. */
  const [saved, setSaved] = useState<{ employees: number; startsOn: string | null; recalculating: boolean } | null>(null);
  const saveFirst = useSaveFirst();
  const shown = useContext(StepShown);
  if (!shown && open !== null) setOpen(null);
  const select = useCallback(() => {
    if (saveFirst()) {
      forgetHash(templateLineageId);
      return;
    }
    setSaved(null);
    setOpen('select');
  }, [saveFirst, templateLineageId]);

  // "Edit selection" on the conflict list, and the panel's own "Open <table>", link to #select-<lineage>; opening the panel from the address keeps the
  // link a plain link. A new table's first save comes back to it, too.
  useEffect(() => {
    if (stopped) return;
    const fromHash = () => {
      if (window.location.hash === `#select-${templateLineageId}`) select();
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [templateLineageId, stopped, select]);

  return (
    <div id={`select-${templateLineageId}`} className="flex flex-wrap gap-2">
      <button
        type="button"
        className={btn}
        onClick={select}
        disabled={stopped}
        aria-describedby={stopped ? `select-stopped-${templateLineageId}` : undefined}
        data-testid={`select-employees-${templateLineageId}`}
      >
        {t('selectButton')}
      </button>
      <button type="button" className={btn} onClick={() => setOpen('list')}>
        {t('viewListButton')}
      </button>
      {open === 'select' ? (
        <EntitlementSelectionDrawer
          templateLineageId={templateLineageId}
          tableName={tableName}
          leaveTypeName={leaveTypeName}
          savedMode={savedMode}
          savedCriteria={savedCriteria}
          filterFields={filterFields}
          limitFields={limitFields}
          legacyRuleCount={legacyRuleCount}
          onSaved={setSaved}
          onClose={() => {
            setOpen(null);
            forgetHash(templateLineageId);
          }}
        />
      ) : null}
      {saved ? (
        <div
          role="status"
          className="w-full rounded-lg border border-emerald-500/30 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 [overflow-wrap:anywhere] dark:bg-emerald-500/10 dark:text-emerald-300"
          data-testid={`selection-saved-${templateLineageId}`}
        >
          <p className="font-semibold">
            {saved.startsOn
              ? t('panel.saved.later', { date: formatDmy(saved.startsOn), count: saved.employees, table: tableName })
              : t('panel.saved.now', { count: saved.employees, table: tableName })}
          </p>
          {saved.recalculating ? <p>{t('panel.saved.balances')}</p> : null}
        </div>
      ) : null}
      {stopped ? (
        <p id={`select-stopped-${templateLineageId}`} className="w-full text-xs text-muted-foreground">
          {t('panel.stopped')}
        </p>
      ) : null}
      {open === 'list' ? (
        <TableEmployeesDrawer templateLineageId={templateLineageId} tableName={tableName} onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
}

/** The address no longer names the panel, so the same link opens it again. */
function forgetHash(templateLineageId: string) {
  if (window.location.hash === `#select-${templateLineageId}`) history.replaceState(null, '', window.location.pathname + window.location.search);
}

function TableEmployeesDrawer({ templateLineageId, tableName, onClose }: { templateLineageId: string; tableName: string; onClose: () => void }) {
  const t = useTranslations('admin.entitlementSelection');
  const fetchPage = useCallback(
    (after: SelectionCursor | null) => listEntitlementTableEmployeesAction({ templateLineageId, after }),
    [templateLineageId],
  );
  return <EmployeeListDrawer title={t('viewListTitle', { table: tableName })} fetchPage={fetchPage} onClose={onClose} />;
}
