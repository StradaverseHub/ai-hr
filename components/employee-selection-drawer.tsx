'use client';

/**
 * SELECT ELIGIBLE EMPLOYEES: the panel, once. 16282297 built it for entitlement tables; cc6006e7 stage 1 gave it a second
 * owner, the company's choice of who may ask for a replacement credit. This file is the panel and the list drawer; an OWNER
 * (`EmployeeSelectionOwner`) says whose selection it is: its title, its filters, and the three calls that search, save and
 * list. The owners are app/admin/leave/entitlements/templates/entitlement-selection-panel.tsx,
 * app/admin/leave-config/leave-credit/rules/request-selection.tsx and, for its filters alone (b0cdd1da),
 * app/admin/attendance/settings/ot-claimable/template-form.tsx.
 *
 * NEVER EVERY EMPLOYEE IN THE BROWSER. The panel holds the filters, the search and a list of pending CHANGES
 * (`SelectionOp`), never the selected set. Each page of rows, its ticks and the two counts come from the server
 * (core/employee-selection.ts), which applies the changes in SQL; "Select all filtered" is one change, sent as the filter
 * itself. Save Selection sends the same changes and the server computes the members.
 *
 * NO <form> IN HERE. The drawer is a portal, but React events still bubble through the component tree to a form around the
 * button that opened it; every control is a button with type="button" and nothing submits.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Drawer } from '@/components/ui/drawer';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { inputCls } from '@/components/ui';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { cn } from '@/lib/utils';
import type { SelectionCandidate, SelectionCursor, SelectionOp, SelectionSearchResult, TableEmployee } from '@/packs/leave/service';

/** One filter of the panel: a criteria axis and its choices, taken from the criteria builder's own sections. */
/** `left`: a value a saved choice still holds although its list no longer offers it. */
export type SelectionFilterField = { name: string; label: string; options: { value: string; label: string; left?: true }[] };

export type SelectionCriteria = Record<string, string[]>;

export type SelectionAnswer<T> = { ok: true; value: T } | { ok: false; error: string };
/** `details` is drawn under the refusal (an entitlement table lists the employees in two tables). */
export type SelectionSaveAnswer = { ok: true } | { ok: false; error: string; details?: ReactNode };
export type SelectionToSave = { mode: 'criteria'; criteria: SelectionCriteria } | { mode: 'named'; ops: SelectionOp[] };

export type EmployeeSelectionOwner = {
  /** One per selection on the page: names the radio group. */
  id: string;
  title: string;
  /** What is saved today; null when nothing is. */
  mode: 'criteria' | 'named' | null;
  criteria: SelectionCriteria;
  filterFields: SelectionFilterField[];
  /** Said above the filters, e.g. that an older kind of selection is still in force. */
  note?: ReactNode;
  /**
   * What a row shows. 'company': name, employee ID and company, for a selection that spans companies. 'organisation': name
   * with the ID below, department, job grade and employment type, for a selection inside one company.
   */
  rows: 'company' | 'organisation';
  /**
   * b0cdd1da: the filters are the whole choice, and the form behind the panel saves them (OT Claimable Condition). The two ways to
   * choose are not offered, `save` hands the filters to that form, and the page is not drawn again. The button then says this.
   */
  filtersOnly?: { saveLabel: string };
  /** The three must keep their identity between renders (useCallback): a new one reloads the list. */
  search: (input: { filter: { search: string; criteria: SelectionCriteria }; ops: SelectionOp[]; after: SelectionCursor | null }) => Promise<SelectionAnswer<SelectionSearchResult>>;
  save: (selection: SelectionToSave) => Promise<SelectionSaveAnswer>;
};

export const selectionBtn =
  'inline-flex min-h-9 items-center rounded-md border border-border px-3 text-sm hover:bg-muted disabled:opacity-50';
const primaryBtn =
  'inline-flex min-h-9 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50';

/** Only the multi-choice axes travel; a stored range axis (hire dates, years of service) is kept as it was. */
export function selectionCriteriaOf(raw: Record<string, unknown> | null | undefined): SelectionCriteria {
  const out: SelectionCriteria = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string');
  return out;
}

export function EmployeeSelectionDrawer({ owner, onClose }: { owner: EmployeeSelectionOwner; onClose: () => void }) {
  const { id, title, mode: savedMode, criteria: savedCriteria, filterFields, note, filtersOnly, search: searchOwner, save: saveOwner } = owner;
  const organisation = owner.rows === 'organisation';
  const t = useTranslations('admin.entitlementSelection');
  const router = useRouter();
  const [mode, setMode] = useState<'criteria' | 'named'>(savedMode ?? 'criteria');
  // Criteria mode: the filters ARE the selection. Named mode: the filters only narrow the list.
  const [filters, setFilters] = useState<SelectionCriteria>(savedMode === 'named' ? {} : savedCriteria);
  const [search, setSearch] = useState('');
  const [ops, setOps] = useState<SelectionOp[]>([]);
  const [rows, setRows] = useState<SelectionCandidate[]>([]);
  const [more, setMore] = useState(false);
  const [counts, setCounts] = useState<{ matching: number; capped: boolean; selected: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<ReactNode>(null);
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
      const res = await searchOwner({ filter, ops: effectiveOps, after });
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
    [searchOwner, filter, effectiveOps],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(null), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  const switchMode = (next: 'criteria' | 'named') => {
    if (next === mode) return;
    setMode(next);
    setDetails(null);
    if (next === 'named') {
      // Start from what is saved today: its saved names, or everyone its filters match.
      setOps(savedMode === 'named' ? [] : [{ kind: 'addFiltered', filter: { criteria: filters } }]);
    } else {
      setOps([]);
    }
  };

  const push = (op: SelectionOp) => setOps((prev) => [...prev, op]);
  const lastRow = rows[rows.length - 1];

  const save = async () => {
    setBusy(true);
    setSaving(true);
    setError(null);
    setDetails(null);
    const res = await saveOwner(mode === 'criteria' ? { mode, criteria: filters } : { mode, ops });
    setBusy(false);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      setDetails(res.details ?? null);
      return;
    }
    onClose();
    if (!filtersOnly) redrawPageKeepingFrame(router);
  };

  const problem = error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;

  return (
    <Drawer
      open
      onOpenChange={(o) => (o ? null : onClose())}
      title={title}
      // Three filters across need the room; an open filter list in the third column still fits inside the panel.
      className={organisation ? 'lg:w-[56rem]' : undefined}
      footer={
        <>
          {/* In the footer, a refusal grows upwards over the list: the filters HR was using do not move. */}
          {organisation && problem ? <div className="mb-2">{problem}</div> : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm" data-testid="selection-count">
              {counts ? t('selectedCount', { count: counts.selected }) : ''}
            </span>
            <div className="flex gap-2">
              <button type="button" className={selectionBtn} onClick={onClose} disabled={busy}>
                {t('cancel')}
              </button>
              <button type="button" className={primaryBtn} onClick={save} disabled={busy}>
                {filtersOnly ? filtersOnly.saveLabel : organisation ? <SaveLabel saving={saving} /> : busy ? t('saving') : t('saveSelection')}
              </button>
            </div>
          </div>
        </>
      }
    >
      <div className="space-y-4">
        {filtersOnly ? null : <fieldset className={organisation ? 'grid gap-3 sm:grid-cols-2' : 'space-y-2'}>
          {(['criteria', 'named'] as const).map((m) => (
            <label key={m} className="flex items-start gap-2 text-sm">
              <input type="radio" name={`selection-mode-${id}`} checked={mode === m} onChange={() => switchMode(m)} />
              <span>
                <span className="font-medium">{m === 'criteria' ? t('modeCriteria') : t('modeNamed')}</span>
                <span className="block text-xs text-muted-foreground">{m === 'criteria' ? t('modeCriteriaHint') : t('modeNamedHint')}</span>
              </span>
            </label>
          ))}
        </fieldset>}
        {note}

        <div className="space-y-2">
          <label className="block text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">{t('searchLabel')}</span>
            <input className={inputCls} value={search} placeholder={t('searchPlaceholder')} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <div className={cn('grid gap-3 sm:grid-cols-2', organisation && 'lg:grid-cols-3')}>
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
              <button type="button" className={selectionBtn} onClick={() => push({ kind: 'addFiltered', filter })} disabled={busy}>
                {t('selectAllFiltered')}
              </button>
              <button type="button" className={selectionBtn} onClick={() => push({ kind: 'removeFiltered', filter })} disabled={busy}>
                {t('unselectAllFiltered')}
              </button>
              <button type="button" className={selectionBtn} onClick={() => push({ kind: 'clear' })} disabled={busy}>
                {t('clearSelection')}
              </button>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">{t('criteriaModeTicksNote')}</span>
          )}
        </div>

        {organisation ? null : problem}
        {details}

        {/* 'organisation': columns of a fixed width, so another set of rows does not shift them. */}
        <table className={cn('w-full text-sm', organisation && 'table-fixed [overflow-wrap:anywhere]')}>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="w-8 p-2" />
              <th className="p-2">{t('colEmployee')}</th>
              {organisation ? (
                <>
                  <th className="p-2">{t('colDepartment')}</th>
                  <th className="p-2">{t('colJobGrade')}</th>
                  <th className="p-2">{t('colEmploymentType')}</th>
                </>
              ) : (
                <>
                  <th className="p-2">{t('colEmployeeId')}</th>
                  <th className="p-2">{t('colCompany')}</th>
                </>
              )}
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
                {organisation ? (
                  <OrganisationCells row={r} />
                ) : (
                  <>
                    <td className="p-2">{r.name}</td>
                    <td className="p-2">{r.employeeCode ?? ''}</td>
                    <td className="p-2">{r.company}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!busy && rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('noMatches')}</p> : null}
        {more && lastRow ? (
          <button type="button" className={selectionBtn} disabled={busy} onClick={() => void load({ name: lastRow.name, id: lastRow.employmentId })}>
            {busy ? t('loading') : t('loadMore')}
          </button>
        ) : null}
      </div>
    </Drawer>
  );
}

/** Both labels lie on one place, so the button is as wide as the longer one and Cancel beside it never moves; "Saving…" is
 *  said while the selection is saved, not while the list is searched. */
function SaveLabel({ saving }: { saving: boolean }) {
  const t = useTranslations('admin.entitlementSelection');
  return (
    <span className="grid place-items-center">
      <span aria-hidden={saving || undefined} className={cn('col-start-1 row-start-1', saving && 'invisible')}>
        {t('saveSelection')}
      </span>
      <span aria-hidden={!saving || undefined} className={cn('col-start-1 row-start-1', !saving && 'invisible')}>
        {t('saving')}
      </span>
    </span>
  );
}

type OrganisationRow = { name: string; employeeCode: string | null; department?: string | null; jobGrade?: string | null; employmentType?: string | null };

/** The employment type's words are the four the personnel form uses; a value outside them is shown as stored. */
function OrganisationCells({ row }: { row: OrganisationRow }) {
  const tType = useTranslations('people.wizard.employmentType');
  const type = row.employmentType;
  const known = type === 'full_time' ? tType('full_time') : type === 'part_time' ? tType('part_time') : type === 'contract' ? tType('contract') : type === 'intern' ? tType('intern') : (type ?? '');
  return (
    <>
      <td className="p-2">
        {row.name}
        <span className="block text-xs text-muted-foreground">{row.employeeCode ?? ''}</span>
      </td>
      <td className="p-2">{row.department ?? ''}</td>
      <td className="p-2">{row.jobGrade ?? ''}</td>
      <td className="p-2">{known}</td>
    </>
  );
}

export type EmployeeListAnswer = SelectionAnswer<{ rows: TableEmployee[]; more: boolean }>;

/** One keyset-paged list of employees in a drawer: "View list" of a selection, or the employees in no table. */
export function EmployeeListDrawer({
  title,
  emptyText,
  rows: columns = 'company',
  fetchPage,
  onClose,
}: {
  title: string;
  /** Said when nobody is in the list; the entitlement tables' words when omitted. */
  emptyText?: string;
  rows?: 'company' | 'organisation';
  fetchPage: (after: SelectionCursor | null) => Promise<EmployeeListAnswer>;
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
        {columns === 'organisation' ? (
          <table className="w-full table-fixed text-sm [overflow-wrap:anywhere]">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="p-2">{t('colEmployee')}</th>
                <th className="p-2">{t('colDepartment')}</th>
                <th className="p-2">{t('colJobGrade')}</th>
                <th className="p-2">{t('colEmploymentType')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employmentId} className="border-b border-border/50">
                  <OrganisationCells row={r} />
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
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
        )}
        {!busy && rows.length === 0 && !error ? <p className="text-sm text-muted-foreground">{emptyText ?? t('viewListEmpty')}</p> : null}
        {more && lastRow ? (
          <button type="button" className={selectionBtn} disabled={busy} onClick={() => void load({ name: lastRow.name, id: lastRow.employmentId })}>
            {busy ? t('loading') : t('loadMore')}
          </button>
        ) : null}
      </div>
    </Drawer>
  );
}
