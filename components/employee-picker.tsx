'use client';

/**
 * PICK EMPLOYEES ONE BY ONE (boards 864b2f2d Leave Adjustments and ae9af453 Generate Entitlement): search on the left, who is
 * selected on the right, and a box to paste Employee IDs.
 *
 * NEVER EVERY EMPLOYEE IN THE BROWSER. The search is answered a page at a time by the server under the administrator's own
 * company access (core/employee-selection.ts `searchEmployeePicks`), and a pasted list is read there too
 * (`resolvePastedEmployees`), by the same rule the save applies (lib/employment-selection.ts).
 *
 * THE FORM CONTRACT IS UNCHANGED. One hidden `employmentIds` for each person picked, and the pasted text as typed in
 * `employmentIdsRaw`; the save merges them itself. Tick boxes and search boxes carry no name, and nothing in here reaches the
 * form's change listener: the parent watches `pick.ids`.
 *
 * `useEmployeePick` holds the selection in the parent, so it survives a change of method and of step. `active={false}` hides
 * the block and disables its fieldset: it is kept, and nothing of it posts.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { inputCls, pagerStepButtonCls } from '@/components/ui';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import { cn } from '@/lib/utils';
import { matchesEmployeeSearch } from '@/lib/employee-search';
import type { EmployeePick, EmployeePickPage, PastedEmployees, SelectionCursor } from '@/packs/leave/service';

export type SearchEmployees = (input: { search: string; after: SelectionCursor | null; all?: boolean }) => Promise<SearchAnswer<EmployeePickPage>>;
export type ResolvePasted = (input: { pasted: string }) => Promise<SearchAnswer<PastedEmployees>>;

const PASTE_WAIT_MS = 400;
/** Rows of the selected list drawn at a time; its search and pages reach the rest. */
const SELECTED_PAGE = 50;

const byId = (rows: readonly EmployeePick[]): ReadonlyMap<string, EmployeePick> => new Map(rows.map((r) => [r.id, r] as const));

/** `chosen`: the employees the page was opened with (470dbc9d); read once. */
export function useEmployeePick(resolve: ResolvePasted, chosen: readonly EmployeePick[] = []) {
  const [picked, setPicked] = useState<ReadonlyMap<string, EmployeePick>>(() => byId(chosen));
  const [pasted, setPasted] = useState('');
  const [answer, setAnswer] = useState<{ pasted: string; result: SearchAnswer<PastedEmployees> } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const blank = pasted.trim() === '';

  useEffect(() => {
    if (blank) return;
    let stale = false;
    const timer = setTimeout(async () => {
      let result: SearchAnswer<PastedEmployees>;
      try {
        result = await resolve({ pasted });
      } catch {
        result = { ok: false, error: '' };
      }
      if (!stale) setAnswer({ pasted, result });
    }, PASTE_WAIT_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [blank, pasted, resolve, attempt]);

  // An answer counts only for the text that is in the box now.
  const read = !blank && answer?.pasted === pasted ? answer.result : null;
  const value = read?.ok ? read.value : null;
  const ids = useMemo(() => [...new Set([...picked.keys(), ...(value?.ids ?? [])])], [picked, value]);

  return {
    picked,
    pasted,
    setPasted,
    /** Everyone selected, as the save will merge them: picked, then pasted (an unrecognised reference included). */
    ids,
    unmatched: value?.unmatched ?? [],
    /** Employees the pasted list names. */
    pastedEmployees: value?.employees ?? [],
    /** The pasted list is still being read, so `ids` is not complete yet. */
    pending: !blank && !read,
    /** Why the pasted list could not be read; '' without a reason to show, null when it was. */
    error: read && !read.ok ? read.error : null,
    retry: () => {
      setAnswer(null);
      setAttempt((n) => n + 1);
    },
    add: (rows: readonly EmployeePick[]) => setPicked((prev) => new Map([...prev, ...rows.map((r) => [r.id, r] as const)])),
    remove: (id: string) =>
      setPicked((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      }),
    /** These and nobody else. */
    replace: (rows: readonly EmployeePick[]) => {
      setPicked(byId(rows));
      setPasted('');
    },
    clear: () => {
      setPicked(new Map());
      setPasted('');
    },
  };
}
export type EmployeePickState = ReturnType<typeof useEmployeePick>;

export function EmployeePicker({
  pick,
  search,
  active = true,
  className,
}: {
  pick: EmployeePickState;
  /** The server action. It must keep its identity between renders: a new one reads the list again. */
  search: SearchEmployees;
  active?: boolean;
  className?: string;
}) {
  const t = useTranslations('components.employeePicker');
  const list = usePagedSearch<EmployeePick, SelectionCursor>(search, active);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const total = list.page?.total;

  const addAll = async () => {
    setAdding(true);
    setAddError(null);
    const answer = await search({ search: list.search, after: null, all: true }).catch(() => null);
    setAdding(false);
    if (answer?.ok) pick.add(answer.value.rows);
    else setAddError(answer?.error || t('addAllFailed'));
  };

  return (
    <fieldset
      hidden={!active}
      disabled={!active}
      onChange={(e) => e.stopPropagation()}
      // Enter in a search box or on a tick box would submit the form around it.
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
      }}
      className={cn('min-w-0 space-y-4', className)}
      data-testid="employee-picker"
    >
      {[...pick.picked.keys()].map((id) => (
        <input key={id} type="hidden" name="employmentIds" value={id} />
      ))}
      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-label={t('chooseTitle')} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-4">
          <h3 className="flex h-6 items-center text-sm font-semibold">{t('chooseTitle')}</h3>
          <PagedSearchBox list={list} label={t('search')} placeholder={t('searchPlaceholder')} className="w-full" />
          <div className="flex min-h-6 items-center text-sm">
            <button
              type="button"
              onClick={() => void addAll()}
              // Only when every match can be taken at once, and only for the list on screen.
              disabled={adding || list.busy || !total || total.capped || total.count === 0}
              className={pagerStepButtonCls}
            >
              {t('addAll')}
            </button>
            {addError ? (
              <span role="alert" className="ml-3 min-w-0 truncate text-destructive">
                {addError}
              </span>
            ) : null}
          </div>
          <ul aria-label={t('chooseTitle')} aria-busy={list.busy} className="h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {list.rows.map((row) => (
              <li key={row.id}>
                <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-muted/50">
                  <input
                    type="checkbox"
                    checked={pick.picked.has(row.id)}
                    onChange={(e) => (e.target.checked ? pick.add([row]) : pick.remove(row.id))}
                    className="size-4 shrink-0"
                  />
                  <Person row={row} />
                </label>
              </li>
            ))}
            {list.page && list.rows.length === 0 ? (
              <li className="px-3 py-3 text-sm text-muted-foreground">
                {list.search.trim() ? t('noMatch', { query: list.search.trim() }) : t('nobody')}
              </li>
            ) : null}
          </ul>
          <PagedSearchPager list={list} />
        </section>
        <Selected pick={pick} />
      </div>
      <PasteBox pick={pick} />
    </fieldset>
  );
}

/** Name, then Employee ID and position. */
function Person({ row }: { row: EmployeePick }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm">{row.name}</span>
      <span className="block truncate text-xs text-muted-foreground">{[row.employeeCode, row.position].filter(Boolean).join(' · ')}</span>
    </span>
  );
}

function Selected({ pick }: { pick: EmployeePickState }) {
  const t = useTranslations('components.employeePicker');
  const tPage = useTranslations('components.pagedSearch');
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const rows = useMemo(
    () => [
      ...[...pick.picked.values()].map((row) => ({ row, pasted: false })),
      ...pick.pastedEmployees.filter((row) => !pick.picked.has(row.id)).map((row) => ({ row, pasted: true })),
    ],
    [pick.picked, pick.pastedEmployees],
  );
  const found = useMemo(() => rows.filter(({ row }) => matchesEmployeeSearch(row, query)), [rows, query]);
  const page = Math.min(at, Math.max(0, Math.ceil(found.length / SELECTED_PAGE) - 1));
  const from = page * SELECTED_PAGE;
  const shown = found.slice(from, from + SELECTED_PAGE);

  return (
    <section aria-label={t('selectedTitle')} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-4">
      <div className="flex h-6 items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{t('selectedTitle')}</h3>
        <span role="status" className="text-sm tabular-nums text-muted-foreground" data-testid="employee-picker-count">
          {t('selectedCount', { count: rows.length })}
        </span>
      </div>
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        placeholder={t('searchPlaceholder')}
        aria-label={t('searchSelected')}
        className={cn(inputCls, 'w-full')}
      />
      <div className="flex min-h-6 items-center text-sm">
        <button type="button" onClick={pick.clear} disabled={rows.length === 0 && !pick.pasted} className={pagerStepButtonCls}>
          {t('clear')}
        </button>
      </div>
      <ul aria-label={t('selectedTitle')} className="h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {shown.map(({ row, pasted }) => (
          <li key={row.id} className="flex min-h-12 items-center gap-3 px-3 py-1.5">
            <Person row={row} />
            {pasted ? (
              <span className="shrink-0 text-xs text-muted-foreground">{t('pasted')}</span>
            ) : (
              <button
                type="button"
                aria-label={t('remove', { name: row.name })}
                onClick={() => pick.remove(row.id)}
                className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X aria-hidden className="size-4" />
              </button>
            )}
          </li>
        ))}
        {shown.length === 0 ? (
          <li className="px-3 py-3 text-sm text-muted-foreground">{rows.length ? t('noMatch', { query: query.trim() }) : t('nobodySelected')}</li>
        ) : null}
      </ul>
      <div className="flex h-9 items-center justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-muted-foreground">
          {found.length ? tPage('range', { from: from + 1, to: from + shown.length, total: found.length }) : ''}
        </span>
        <span className="flex shrink-0 gap-4">
          <button type="button" disabled={page === 0} onClick={() => setAt(page - 1)} className={pagerStepButtonCls}>
            {tPage('previous')}
          </button>
          <button type="button" disabled={from + shown.length >= found.length} onClick={() => setAt(page + 1)} className={pagerStepButtonCls}>
            {tPage('next')}
          </button>
        </span>
      </div>
    </section>
  );
}

function PasteBox({ pick }: { pick: EmployeePickState }) {
  const t = useTranslations('components.employeePicker');
  const tPage = useTranslations('components.pagedSearch');
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium">
        {t('paste')}
        <textarea
          name="employmentIdsRaw"
          rows={3}
          value={pick.pasted}
          onChange={(e) => pick.setPasted(e.target.value)}
          className={cn(inputCls, 'mt-1.5 h-auto w-full resize-none font-mono')}
        />
      </label>
      <p className="text-xs text-muted-foreground">{t('pasteHelp')}</p>
      {/* One height whatever it says; a long list of unrecognised references scrolls inside it. */}
      <p role="status" className="h-10 overflow-y-auto text-sm">
        {pick.pending ? (
          <span className="text-muted-foreground">{t('pasteReading')}</span>
        ) : pick.error !== null ? (
          <span className="text-destructive">
            {pick.error || t('pasteFailed')}{' '}
            <button type="button" onClick={pick.retry} className="font-medium underline underline-offset-4">
              {tPage('retry')}
            </button>
          </span>
        ) : pick.unmatched.length ? (
          <span className="text-destructive">{t('pasteUnmatched', { list: pick.unmatched.join(', ') })}</span>
        ) : pick.pastedEmployees.length ? (
          <span className="text-muted-foreground">{t('pasteRead', { count: pick.pastedEmployees.length })}</span>
        ) : null}
      </p>
    </div>
  );
}
