'use client';

/**
 * 16282297 — "Select Eligible Employees" and "View list" for ONE entitlement table: two buttons and the two drawers
 * they open. A reusable island: the leave type's Entitlement tab renders it on every table card today, and the new-type
 * set-up flow (phase B) renders the same component on its Entitlement Tables and Review steps.
 *
 * NEVER EVERY EMPLOYEE IN THE BROWSER. The panel holds the filters, the search and a list of pending CHANGES
 * (`SelectionOp`), never the selected set. Each page of rows, its ticks and the two counts come from the server
 * (`searchEntitlementSelectionAction`), which applies the changes in SQL; "Select all filtered" is one change, sent as
 * the filter itself. Save Selection sends the same changes and the server computes the members.
 *
 * NO <form> IN HERE. The drawer is a portal, but React events still bubble through the component tree to the tab's
 * card form around the cards; every control is a button with type="button" and nothing submits.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Drawer } from '@/components/ui/drawer';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { inputCls } from '@/components/ui';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { OverlapConflict, SelectionCandidate, SelectionCursor, SelectionOp, TableEmployee } from '@/packs/leave/service';
import {
  listEntitlementTableEmployeesAction,
  listLeaveTypeUncoveredEmployeesAction,
  saveEntitlementSelectionAction,
  searchEntitlementSelectionAction,
} from './selection-actions';
import { EntitlementConflictList } from './entitlement-conflict-list';

/** One filter of the panel: a criteria axis and its choices, taken from the criteria builder's own sections. */
export type SelectionFilterField = { name: string; label: string; options: { value: string; label: string }[] };

type Criteria = Record<string, string[]>;

const btn =
  'inline-flex min-h-9 items-center rounded-md border border-border px-3 text-sm hover:bg-muted disabled:opacity-50';
const primaryBtn =
  'inline-flex min-h-9 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50';

/** Only the multi-choice axes travel; a stored range axis (hire dates, years of service) is kept as it was. */
function criteriaOf(raw: Record<string, unknown> | null | undefined): Criteria {
  const out: Criteria = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string');
  return out;
}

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
          savedCriteria={criteriaOf(savedCriteria)}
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
  savedCriteria: Criteria;
  filterFields: SelectionFilterField[];
  legacyRuleCount: number;
  onClose: () => void;
}) {
  const t = useTranslations('admin.entitlementSelection');
  const router = useRouter();
  const [mode, setMode] = useState<'criteria' | 'named'>(savedMode ?? 'criteria');
  // Criteria mode: the filters ARE the selection. Named mode: the filters only narrow the list.
  const [filters, setFilters] = useState<Criteria>(savedMode === 'named' ? {} : savedCriteria);
  const [search, setSearch] = useState('');
  const [ops, setOps] = useState<SelectionOp[]>([]);
  const [rows, setRows] = useState<SelectionCandidate[]>([]);
  const [more, setMore] = useState(false);
  const [counts, setCounts] = useState<{ matching: number; capped: boolean; selected: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<{ list: OverlapConflict[]; count: number } | null>(null);
  const request = useRef(0);

  const filter = useMemo(() => ({ search, criteria: filters }), [search, filters]);
  /** What the server ticks: in criteria mode, everyone matching the filters (the search only narrows the list). */
  const effectiveOps = useMemo<SelectionOp[]>(
    () => (mode === 'criteria' ? [{ kind: 'clear' }, { kind: 'addFiltered', filter: { criteria: filters } }] : ops),
    [mode, ops, filters],
  );

  const load = useCallback(
    async (after: SelectionCursor | null) => {
      const mine = ++request.current;
      setBusy(true);
      const res = await searchEntitlementSelectionAction({ templateLineageId, filter, ops: effectiveOps, after });
      if (mine !== request.current) return;
      setBusy(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setError(null);
      setRows((prev) => (after ? [...prev, ...res.value.rows] : res.value.rows));
      setMore(res.value.more);
      setCounts({ matching: res.value.matching, capped: res.value.matchingCapped, selected: res.value.selected });
    },
    [templateLineageId, filter, effectiveOps],
  );

  useEffect(() => {
    const id = window.setTimeout(() => void load(null), 250);
    return () => window.clearTimeout(id);
  }, [load]);

  const switchMode = (next: 'criteria' | 'named') => {
    if (next === mode) return;
    setMode(next);
    setConflicts(null);
    if (next === 'named') {
      // Start from what the table holds today: its saved names, or everyone its filters match.
      setOps(savedMode === 'named' ? [] : [{ kind: 'addFiltered', filter: { criteria: filters } }]);
    } else {
      setOps([]);
    }
  };

  const push = (op: SelectionOp) => setOps((prev) => [...prev, op]);
  const lastRow = rows[rows.length - 1];

  const save = async () => {
    setBusy(true);
    setError(null);
    setConflicts(null);
    const res = await saveEntitlementSelectionAction(
      mode === 'criteria' ? { templateLineageId, mode, criteria: filters } : { templateLineageId, mode, ops },
    );
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      if (res.conflicts?.length) setConflicts({ list: res.conflicts, count: res.conflictCount ?? res.conflicts.length });
      return;
    }
    onClose();
    redrawPageKeepingFrame(router);
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => (o ? null : onClose())}
      title={t('panelTitle', { table: tableName })}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm" data-testid="selection-count">
            {counts ? t('selectedCount', { count: counts.selected }) : ''}
          </span>
          <div className="flex gap-2">
            <button type="button" className={btn} onClick={onClose} disabled={busy}>
              {t('cancel')}
            </button>
            <button type="button" className={primaryBtn} onClick={save} disabled={busy}>
              {busy ? t('saving') : t('saveSelection')}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <fieldset className="space-y-2">
          {(['criteria', 'named'] as const).map((m) => (
            <label key={m} className="flex items-start gap-2 text-sm">
              <input type="radio" name={`selection-mode-${templateLineageId}`} checked={mode === m} onChange={() => switchMode(m)} />
              <span>
                <span className="font-medium">{m === 'criteria' ? t('modeCriteria') : t('modeNamed')}</span>
                <span className="block text-xs text-muted-foreground">{m === 'criteria' ? t('modeCriteriaHint') : t('modeNamedHint')}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {legacyRuleCount > 1 ? <p className="text-xs text-amber-700 dark:text-amber-300">{t('legacyRulesNote', { count: legacyRuleCount })}</p> : null}

        <div className="space-y-2">
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">{t('searchLabel')}</span>
            <input className={inputCls} value={search} placeholder={t('searchPlaceholder')} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {filterFields.map((f) => (
              <MultiSelectPopover
                key={f.name}
                label={f.label}
                allLabel={t('filterAll')}
                options={f.options.map((o) => ({ id: o.value, name: o.label }))}
                selected={new Set(filters[f.name] ?? [])}
                onChange={(next) =>
                  setFilters((prev) => {
                    const out = { ...prev };
                    if (next.size) out[f.name] = [...next];
                    else delete out[f.name];
                    return out;
                  })
                }
                searchPlaceholder={t('filterSearchPlaceholder')}
                selectAllLabel={t('filterSelectAll')}
                clearAllLabel={t('filterClearAll')}
                selectedCount={(n) => t('filterSelectedCount', { count: n })}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {!counts
              ? t('loading')
              : counts.capped
                ? t('matchingCountCapped', { count: counts.matching })
                : t('matchingCount', { count: counts.matching })}
          </span>
          {mode === 'named' ? (
            <>
              <button type="button" className={btn} onClick={() => push({ kind: 'addFiltered', filter })} disabled={busy}>
                {t('selectAllFiltered')}
              </button>
              <button type="button" className={btn} onClick={() => push({ kind: 'removeFiltered', filter })} disabled={busy}>
                {t('unselectAllFiltered')}
              </button>
              <button type="button" className={btn} onClick={() => push({ kind: 'clear' })} disabled={busy}>
                {t('clearSelection')}
              </button>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">{t('criteriaModeTicksNote')}</span>
          )}
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {conflicts ? <EntitlementConflictList conflicts={conflicts.list} conflictCount={conflicts.count} /> : null}

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="w-8 p-2" />
              <th className="p-2">{t('colEmployee')}</th>
              <th className="p-2">{t('colEmployeeId')}</th>
              <th className="p-2">{t('colCompany')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.employmentId} className="border-b border-border/50">
                <td className="p-2">
                  <input
                    type="checkbox"
                    aria-label={t('tickRow', { name: r.name })}
                    checked={r.selected}
                    disabled={mode === 'criteria' || busy}
                    onChange={(e) => push({ kind: e.target.checked ? 'add' : 'remove', employmentIds: [r.employmentId] })}
                  />
                </td>
                <td className="p-2">{r.name}</td>
                <td className="p-2">{r.employeeCode ?? ''}</td>
                <td className="p-2">{r.company}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!busy && rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('noMatches')}</p> : null}
        {more && lastRow ? (
          <button type="button" className={btn} disabled={busy} onClick={() => void load({ name: lastRow.name, id: lastRow.employmentId })}>
            {busy ? t('loading') : t('loadMore')}
          </button>
        ) : null}
      </div>
    </Drawer>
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

type EmployeePage = { ok: true; value: { rows: TableEmployee[]; more: boolean } } | { ok: false; error: string };

/** One keyset-paged list of employees in a drawer: a table's View list, or the employees in no table. */
function EmployeeListDrawer({
  title,
  fetchPage,
  onClose,
}: {
  title: string;
  fetchPage: (after: SelectionCursor | null) => Promise<EmployeePage>;
  onClose: () => void;
}) {
  const t = useTranslations('admin.entitlementSelection');
  const [rows, setRows] = useState<TableEmployee[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (after: SelectionCursor | null) => {
      setBusy(true);
      const res = await fetchPage(after);
      setBusy(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setRows((prev) => (after ? [...prev, ...res.value.rows] : res.value.rows));
      setMore(res.value.more);
    },
    [fetchPage],
  );
  useEffect(() => {
    void load(null);
  }, [load]);
  const lastRow = rows[rows.length - 1];

  return (
    <Drawer open onOpenChange={(o) => (o ? null : onClose())} title={title}>
      <div className="space-y-3">
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <ul className="divide-y text-sm">
          {rows.map((r) => (
            <li key={r.employmentId} className="flex justify-between gap-2 py-1.5">
              <span>
                {r.name}
                {r.employeeCode ? <span className="text-muted-foreground"> ({r.employeeCode})</span> : null}
              </span>
              <span className="text-xs text-muted-foreground">{r.company}</span>
            </li>
          ))}
        </ul>
        {!busy && rows.length === 0 && !error ? <p className="text-sm text-muted-foreground">{t('viewListEmpty')}</p> : null}
        {more && lastRow ? (
          <button type="button" className={btn} disabled={busy} onClick={() => void load({ name: lastRow.name, id: lastRow.employmentId })}>
            {busy ? t('loading') : t('loadMore')}
          </button>
        ) : null}
      </div>
    </Drawer>
  );
}
