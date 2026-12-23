'use client';

/**
 * 16282297 — "Select Eligible Employees" and "View list" for ONE entitlement table: two buttons and the two drawers
 * they open. A reusable island: the leave type's Entitlement tab renders it on every table card today, and the new-type
 * set-up flow (phase B) renders the same component on its Entitlement Tables and Review steps.
 *
 * cc6006e7 — the drawers themselves are components/employee-selection-drawer.tsx, shared with Replacement Credit
 * Configuration. This file is the entitlement table's side of them: its title, its saved selection, its actions and the
 * list of employees who would be in two tables.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  EmployeeListDrawer,
  EmployeeSelectionDrawer,
  selectionBtn as btn,
  selectionCriteriaOf,
  type EmployeeSelectionOwner,
  type SelectionCriteria,
  type SelectionFilterField,
} from '@/components/employee-selection-drawer';
import type { SelectionCursor } from '@/packs/leave/service';
import {
  listEntitlementTableEmployeesAction,
  listLeaveTypeUncoveredEmployeesAction,
  saveEntitlementSelectionAction,
  searchEntitlementSelectionAction,
} from './selection-actions';
import { EntitlementConflictList } from './entitlement-conflict-list';

export type { SelectionFilterField };

export function EntitlementTableSelection({
  templateLineageId,
  tableName,
  mode: savedMode,
  criteria: savedCriteria,
  filterFields,
  legacyRuleCount = 0,
}: {
  templateLineageId: string;
  tableName: string;
  /** The table's saved selection; null when it has none yet. */
  mode: 'criteria' | 'named' | null;
  criteria: Record<string, unknown> | null;
  filterFields: SelectionFilterField[];
  /** More than one rule in force on this table (a legacy shape the save collapses to one). */
  legacyRuleCount?: number;
}) {
  const t = useTranslations('admin.entitlementSelection');
  const [open, setOpen] = useState<'select' | 'list' | null>(null);

  // "Edit selection" on the conflict list links to #select-<lineage>; opening the panel from the address keeps the
  // link a plain link (it works from any card and from the set-up flow's Review step).
  useEffect(() => {
    const fromHash = () => {
      if (window.location.hash === `#select-${templateLineageId}`) setOpen('select');
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [templateLineageId]);

  return (
    <div id={`select-${templateLineageId}`} className="flex flex-wrap gap-2">
      <button type="button" className={btn} onClick={() => setOpen('select')} data-testid={`select-employees-${templateLineageId}`}>
        {t('selectButton')}
      </button>
      <button type="button" className={btn} onClick={() => setOpen('list')}>
        {t('viewListButton')}
      </button>
      {open === 'select' ? (
        <SelectionDrawer
          templateLineageId={templateLineageId}
          tableName={tableName}
          savedMode={savedMode}
          savedCriteria={savedCriteria}
          filterFields={filterFields}
          legacyRuleCount={legacyRuleCount}
          onClose={() => {
            setOpen(null);
            if (window.location.hash === `#select-${templateLineageId}`) {
              history.replaceState(null, '', window.location.pathname + window.location.search);
            }
          }}
        />
      ) : null}
      {open === 'list' ? (
        <TableEmployeesDrawer templateLineageId={templateLineageId} tableName={tableName} onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
}

function SelectionDrawer({
  templateLineageId,
  tableName,
  savedMode,
  savedCriteria,
  filterFields,
  legacyRuleCount,
  onClose,
}: {
  templateLineageId: string;
  tableName: string;
  savedMode: 'criteria' | 'named' | null;
  savedCriteria: Record<string, unknown> | null;
  filterFields: SelectionFilterField[];
  legacyRuleCount: number;
  onClose: () => void;
}) {
  const t = useTranslations('admin.entitlementSelection');
  const criteria = useMemo<SelectionCriteria>(() => selectionCriteriaOf(savedCriteria), [savedCriteria]);
  const search = useCallback<EmployeeSelectionOwner['search']>(
    (input) => searchEntitlementSelectionAction({ templateLineageId, ...input }),
    [templateLineageId],
  );
  const save = useCallback<EmployeeSelectionOwner['save']>(
    async (selection) => {
      const res = await saveEntitlementSelectionAction({ templateLineageId, ...selection });
      if (res.ok) return { ok: true };
      return {
        ok: false,
        error: res.error,
        details: res.conflicts?.length ? (
          <EntitlementConflictList conflicts={res.conflicts} conflictCount={res.conflictCount ?? res.conflicts.length} />
        ) : undefined,
      };
    },
    [templateLineageId],
  );
  return (
    <EmployeeSelectionDrawer
      owner={{
        id: templateLineageId,
        title: t('panelTitle', { table: tableName }),
        mode: savedMode,
        criteria,
        filterFields,
        note:
          legacyRuleCount > 1 ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">{t('legacyRulesNote', { count: legacyRuleCount })}</p>
          ) : null,
        rows: 'company',
        search,
        save,
      }}
      onClose={onClose}
    />
  );
}

function TableEmployeesDrawer({ templateLineageId, tableName, onClose }: { templateLineageId: string; tableName: string; onClose: () => void }) {
  const t = useTranslations('admin.entitlementSelection');
  const fetchPage = useCallback(
    (after: SelectionCursor | null) => listEntitlementTableEmployeesAction({ templateLineageId, after }),
    [templateLineageId],
  );
  return <EmployeeListDrawer title={t('viewListTitle', { table: tableName })} fetchPage={fetchPage} onClose={onClose} />;
}

/**
 * Phase B — the set-up Review's "in no table" warning: its count and a View list of the leave type's active employees
 * no selecting table holds (`listLeaveTypeUncoveredEmployeesAction`), in the same keyset-paged drawer as a table's list.
 */
export function LeaveTypeUncoveredList({ leaveTypeId, label, title }: { leaveTypeId: string; label: string; title: string }) {
  const t = useTranslations('admin.entitlementSelection');
  const [open, setOpen] = useState(false);
  const fetchPage = useCallback(
    (after: SelectionCursor | null) => listLeaveTypeUncoveredEmployeesAction({ leaveTypeId, after }),
    [leaveTypeId],
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>{label}</span>
      <button type="button" className={btn} onClick={() => setOpen(true)} data-testid="uncovered-view-list">
        {t('viewListButton')}
      </button>
      {open ? <EmployeeListDrawer title={title} fetchPage={fetchPage} onClose={() => setOpen(false)} /> : null}
    </span>
  );
}
