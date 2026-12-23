'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';
import { inputCls } from '@/components/ui';
import { matchesEmployeeSearch } from '@/lib/employee-search';
import type { EmployeePickOption } from '@/lib/employment-selection';

/**
 * 9e2b2778 (revision 2) — STEP ② EMPLOYEE SELECTION, TWO PANES.
 *
 * Left, "Choose employees": By criteria (the criteria controls, passed in as `chooser`) or Pick individually
 * (`EmployeeChecklist`). Right, "Selected employees (N)": every chosen employee, always on screen.
 *
 * ── THE FORM CONTRACT DID NOT CHANGE ──────────────────────────────────────────────────────────────────
 * Pick individually still posts ONE hidden `employmentIds` input per picked id (the MultiSelectPopover contract
 * it replaces), and the paste box still posts `employmentIdsRaw`. Both are merged by the ONE rule in
 * lib/employment-selection.ts, by the live preview and by `openLeaveYearAction` alike. The checklist's own tick
 * boxes carry NO `name`: they are a view of the picked set, never a second field.
 *
 * ── THE RIGHT PANE NEVER DECIDES WHO IS IN THE RUN ────────────────────────────────────────────────────
 * Pick individually: the picked and the pasted employees the page can name (the paste box's unmatched
 * references are listed in red above them, as before). By criteria: the employees the SERVER's dry run says
 * the criteria match (`preview.employees`), read only — the criteria decide that list, so it has no remove
 * button, and while a preview is in flight it says so rather than showing a stale list as current.
 */

/** Rows printed at most per pane; the search narrows the rest. */
const PANE_ROW_LIMIT = 200;

const label = (e: { name: string; employeeCode: string | null }) => (e.employeeCode ? `${e.name} · ${e.employeeCode}` : e.name);

/** Pick individually's left pane: a searchable tick-box list over every employment the page read. */
export function EmployeeChecklist({
  employees,
  picked,
  onChange,
}: {
  employees: EmployeePickOption[];
  picked: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}) {
  const t = useTranslations('admin.leave');
  const [query, setQuery] = useState('');
  // THE HOUSE SEARCH RULE (lib/employee-search.ts): partial name or partial Employee ID, folded, so "emp0008"
  // finds "EMP-0008".
  const matching = useMemo(
    () => (query.trim() ? employees.filter((e) => matchesEmployeeSearch(e, query)) : employees),
    [employees, query],
  );
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };
  const selectAllShown = () => onChange(new Set([...picked, ...matching.map((e) => e.id)]));
  const clear = () => onChange(new Set());

  return (
    <div className="space-y-2">
      {/* THE POSTED FIELD, one per picked id, outside any filter: what is posted never depends on the search. */}
      {[...picked].map((id) => (
        <input key={id} type="hidden" name="employmentIds" value={id} />
      ))}
      <input
        type="search"
        value={query}
        onChange={(e) => {
                // A search is not a selection: keep it from the form's preview listener.
                e.stopPropagation();
                setQuery(e.target.value);
              }}
        // Not a form field: typing a search must not reach the form's change listener as a selection change.
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
        placeholder={t('generateEmployeeSearchPlaceholder')}
        aria-label={t('generateEmployeePicker')}
        className={cn(inputCls, 'w-full')}
      />
      <div className="flex flex-wrap items-center gap-3 text-[11px]">
        <button type="button" onClick={selectAllShown} disabled={matching.length === 0} className="font-medium text-primary hover:underline disabled:opacity-50">
          {t('generateSelectAllShown')}
        </button>
        <button type="button" onClick={clear} disabled={picked.size === 0} className="font-medium text-primary hover:underline disabled:opacity-50">
          {t('generateClearPicked')}
        </button>
        <span className="text-muted-foreground">{t('multiSelectSelectedCount', { count: picked.size })}</span>
      </div>
      {matching.length === 0 ? (
        // A search that finds nobody says so, and names what was searched.
        <p className="rounded-lg bg-muted px-3 py-2 text-[11px] text-muted-foreground">
          {t('generateEmployeeNoMatch', { query: query.trim() })}
        </p>
      ) : (
        <ul aria-label={t('generateEmployeePicker')} className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {matching.slice(0, PANE_ROW_LIMIT).map((e) => (
            <li key={e.id}>
              <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-foreground hover:bg-muted/50">
                <input
                  type="checkbox"
                  checked={picked.has(e.id)}
                  // The form's own change listener must not treat this as a field: the picked set is posted by
                  // the hidden inputs above, and `onChange` schedules the preview itself.
                  onChange={(ev) => {
                    ev.stopPropagation();
                    toggle(e.id);
                  }}
                  className="size-3.5 shrink-0 border-border"
                />
                {label(e)}
              </label>
            </li>
          ))}
        </ul>
      )}
      {matching.length > PANE_ROW_LIMIT && (
        <p className="text-[11px] text-muted-foreground">
          {t('generatePickerShowing', { shown: PANE_ROW_LIMIT, total: matching.length })}
        </p>
      )}
    </div>
  );
}

export type SelectedEmployeeRow = { id: string; name: string; employeeCode: string | null; removable: boolean };

/** The right pane: who is chosen, always on screen. */
export function SelectedEmployeesPane({
  rows,
  state,
  unmatched,
  readOnlyNote,
  onRemove,
  onClearAll,
}: {
  rows: SelectedEmployeeRow[];
  /** 'ready' unless the list is the server's answer and that answer is in flight or failed (By criteria). */
  state: 'ready' | 'pending' | 'failed';
  unmatched: string[];
  /** Set in By criteria mode: the criteria decide this list. */
  readOnlyNote?: ReactNode;
  onRemove?: (id: string) => void;
  onClearAll?: () => void;
}) {
  const t = useTranslations('admin.leave');
  const [query, setQuery] = useState('');
  const shown = useMemo(
    () => (query.trim() ? rows.filter((r) => matchesEmployeeSearch(r, query)) : rows),
    [rows, query],
  );
  const count = state === 'ready' ? rows.length : null;

  return (
    <aside
      aria-labelledby="generate-selected-title"
      className="min-w-0 space-y-2 rounded-lg border border-border bg-card/40 px-3 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span id="generate-selected-title" className="text-xs font-semibold text-foreground">
          {count == null ? t('generateSelectedTitlePending') : t('generateSelectedTitle', { count })}
        </span>
        {onClearAll && rows.length + unmatched.length > 0 && (
          <button type="button" onClick={onClearAll} className="text-[11px] font-medium text-primary hover:underline">
            {t('generateSelectedClearAll')}
          </button>
        )}
      </div>
      {/* The paste box's unreadable references, first and in red, as the paste box itself says. */}
      {unmatched.length > 0 && (
        <p className="text-[11px] font-medium text-destructive">{t('generatePasteUnmatched', { list: unmatched.join(', ') })}</p>
      )}
      {readOnlyNote && <p className="text-[11px] text-muted-foreground">{readOnlyNote}</p>}
      {state === 'pending' ? (
        <p className="text-[11px] text-muted-foreground">{t('adjustmentsMatchedPending')}</p>
      ) : state === 'failed' ? (
        <p className="text-[11px] text-muted-foreground">{t('generateMatchedUnknown')}</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-[11px] text-muted-foreground">{t('generateSelectedNone')}</p>
      ) : (
        <>
          {rows.length > 8 && (
            <input
              type="search"
              value={query}
              onChange={(e) => {
                // A search is not a selection: keep it from the form's preview listener.
                e.stopPropagation();
                setQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
              placeholder={t('generateSelectedSearchPlaceholder')}
              aria-label={t('generateSelectedSearchPlaceholder')}
              className={cn(inputCls, 'w-full')}
            />
          )}
          {shown.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">{t('generateEmployeeNoMatch', { query: query.trim() })}</p>
          ) : (
            <ul aria-labelledby="generate-selected-title" className="max-h-80 divide-y divide-border overflow-y-auto">
              {shown.slice(0, PANE_ROW_LIMIT).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate text-xs text-foreground">
                    {r.name}
                    {r.employeeCode && <span className="text-muted-foreground"> · {r.employeeCode}</span>}
                  </span>
                  {r.removable && onRemove ? (
                    <button
                      type="button"
                      aria-label={t('chipRemoveAria', { name: label(r) })}
                      title={t('chipRemoveAria', { name: label(r) })}
                      onClick={() => onRemove(r.id)}
                      className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      ×
                    </button>
                  ) : !r.removable && onRemove ? (
                    <span className="shrink-0 text-[10px] text-muted-foreground">{t('generateSelectedFromPaste')}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {shown.length > PANE_ROW_LIMIT && (
            <p className="text-[11px] text-muted-foreground">
              {t('generatePickerShowing', { shown: PANE_ROW_LIMIT, total: shown.length })}
            </p>
          )}
        </>
      )}
    </aside>
  );
}

/** One line of the selection summary: the same rows step ③'s `reviewCriteria` lists. */
export type LiveCountCriterion = { name: string; label: string; values: string };

/**
 * 30c294cc — THE LIVE COUNT, at the top of the right-hand column and kept on screen while the filters scroll.
 *
 * ── IT COUNTS NOTHING ITSELF ───────────────────────────────────────────────────────────────────────────
 * Every figure is handed in from the ONE dry run the screen already asks for (`previewAction`, the same
 * rehearsal step ③ and step ④ read): matched = `preview.employees.length` (step ③'s Selected tile), new
 * entitlement = the employees the service marked `granted`. There is no second count query and no client-side
 * guess, so step ② cannot promise a number the run does not produce. Nothing is generated from it.
 *
 * ── NUMBERS AND SUMMARY ARE ONE ANSWER ────────────────────────────────────────────────────────────────
 * `figures` and `criteria` come from the same applied request (the form's sequence guard applies both or
 * neither), so the summary always describes the filters the numbers were computed for. While a newer request
 * is in flight the last answer stays, dimmed, with the pending sentence beside the title.
 */
export function LiveCountPanel({
  mode,
  figures,
  picked,
  updating,
  failed,
  allLeaveTypes,
  criteria,
}: {
  mode: 'criteria' | 'individual';
  /** The last applied answer for THIS mode, or null when there is none yet. */
  figures: { matched: number; newEntitlement: number } | null;
  /** Pick individually: how many employees are picked (the merged selection), known without the server. */
  picked: number;
  updating: boolean;
  failed: boolean;
  /** The answered request chose no leave type in step ①, which the engine reads as every configured type. */
  allLeaveTypes: boolean;
  /** By criteria: the summary rows of the answered request; null in Pick individually or before any answer. */
  criteria: LiveCountCriterion[] | null;
}) {
  const t = useTranslations('admin.leave');
  const primary = mode === 'individual' ? picked : (figures?.matched ?? null);
  const other = figures ? figures.matched - figures.newEntitlement : 0;
  const figure = (value: number | null, testId: string) => (
    <dd data-testid={testId} className="text-3xl font-semibold leading-none tabular-nums text-foreground">
      {value ?? '—'}
    </dd>
  );

  return (
    <div
      role="region"
      aria-labelledby="generate-live-title"
      aria-busy={updating}
      data-testid="generate-live-count"
      className="min-w-0 space-y-2.5 rounded-lg border border-border bg-card px-3 py-3 shadow-sm"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span id="generate-live-title" className="text-xs font-semibold text-foreground">
          {t('generateLiveTitle')}
        </span>
        {failed ? (
          <span className="text-right text-[11px] text-muted-foreground">{t('generateMatchedUnknown')}</span>
        ) : updating || figures == null ? (
          <span className="text-right text-[11px] text-muted-foreground">{t('adjustmentsMatchedPending')}</span>
        ) : null}
      </div>
      <dl aria-live="polite" className={cn('grid grid-cols-2 gap-3 transition-opacity', updating && 'opacity-60')}>
        <div className="flex flex-col-reverse gap-1">
          <dt className="text-[11px] text-muted-foreground">
            {mode === 'individual' ? t('generateLivePicked') : t('generateLiveMatched')}
          </dt>
          {figure(primary, 'generate-live-primary')}
        </div>
        <div className="flex flex-col-reverse gap-1">
          <dt className="text-[11px] text-muted-foreground">{t('generateLiveNew')}</dt>
          {figure(failed ? null : (figures?.newEntitlement ?? null), 'generate-live-new')}
        </div>
      </dl>
      {figures && !failed && other > 0 && (
        <p data-testid="generate-live-other" className="text-[11px] text-muted-foreground">
          {t('generateLiveOther', { count: other })}
        </p>
      )}
      {figures && !failed && allLeaveTypes && (
        <p data-testid="generate-live-all-types" className="text-[11px] text-muted-foreground">
          {t('generateLiveAllTypes')}
        </p>
      )}
      {mode === 'criteria' && criteria && (
        <div className={cn('space-y-1 border-t border-border pt-2 transition-opacity', updating && 'opacity-60')}>
          <p data-testid="generate-live-filters" className="text-[11px] font-medium text-foreground">
            {t('generateLiveFiltersInUse', { count: criteria.length })}
          </p>
          {criteria.length > 0 && (
            <>
              <span id="generate-live-summary-title" className="block text-[11px] text-muted-foreground">
                {t('generateLiveSummaryTitle')}
              </span>
              <ul aria-labelledby="generate-live-summary-title" data-testid="generate-live-summary" className="space-y-0.5 text-[11px] text-foreground">
                {criteria.map((c) => (
                  <li key={c.name} className="break-words">
                    {t('generateReviewCriterion', { label: c.label, values: c.values })}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <p className="text-[10px] text-muted-foreground">{t('generateLiveNote')}</p>
    </div>
  );
}
