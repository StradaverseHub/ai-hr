import Link from 'next/link';
import type { ReactNode } from 'react';
import { Pager, type PagerHrefOver } from '@/components/pager';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import type { KeysetPageState } from '@/lib/pagination';

/**
 * Board 6bffcfc9 — THE DETAIL LISTING OF A STATUTORY FORM, written once for every form that has one.
 *
 * A form's preview shows the form; its people live here, a page at a time, so a company with 1,000+ staff does not
 * get a page as long as its payroll. Built for KWSP Borang A and BBCD first and shaped for the PERKESO forms next
 * (Borang 8A, the EIS (SIP) schedule, SIP 2 and SIP 2A — board b8b9972e), so everything form-specific is the
 * caller's:
 *   • `title` / `subtitle` / `back` — the form's name, its company and period, and Back to THAT form's preview with
 *     the same selection (the caller builds the href from the form's own document query, so every parameter the
 *     preview was opened with survives the round trip);
 *   • `totals` — the exact totals line (employee count, contribution totals). Never capped: statutory totals stay
 *     exact (docs/architecture/FUTURE-BUILD-CONTRACT.md rule 3) whatever the search or the page;
 *   • `search` — a GET search box; its hidden inputs carry the selection so a search never loses it;
 *   • `filters` — optional quick filters (links), e.g. All / Must fix / Check / Ready / Not on this form;
 *   • `columns` — caller-supplied columns, each rendering its own cell;
 *   • `pager` — the shared Pager in KEYSET mode (lib/pagination.ts parseKeysetPageQuery / keysetSlice /
 *     keysetPageState / keysetPagerHrefs); the search-match count is the read's `cappedTotal`;
 *   • `tableWrap` — optional, to put the table inside a caller's form (8A's typed statuses edit rows in place);
 *   • `notice` — optional, anything the caller wants above the table.
 * No string lives in this file. Server component: nothing here needs state.
 *
 * IT GRANTS NOTHING. The page that renders it runs the form's own gate (scope, the Continue gate) before it reads a
 * row, and every action a cell links to enforces its own access.
 */
export type StatutoryListingColumn<R> = {
  key: string;
  label: string;
  /** Right-aligned, tabular figures. */
  numeric?: boolean;
  render: (row: R) => ReactNode;
};

export type StatutoryListingFilter = { key: string; label: string; href: string; active: boolean; count?: number };

export type StatutoryDetailListingProps<R> = {
  title: string;
  subtitle?: string;
  back: { href: string; label: string };
  /** The exact totals line, already formatted. */
  totals: { label: string; value: string }[];
  search: {
    action: string;
    /** The query parameter the box writes (e.g. `q`). */
    name: string;
    value: string;
    label: string;
    placeholder: string;
    submitLabel: string;
    /** The selection (and the active filter) carried on every search. */
    hidden: readonly { name: string; value: string }[];
    clear?: { href: string; label: string };
  };
  filters?: readonly StatutoryListingFilter[];
  filtersLabel?: string;
  notice?: ReactNode;
  columns: readonly StatutoryListingColumn<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  /** A row's tone: `error` and `warning` rows are marked so records needing attention stand out. */
  rowTone?: (row: R) => 'error' | 'warning' | 'muted' | undefined;
  /** What an empty page says. */
  emptyText: string;
  /** The table's accessible name. */
  caption: string;
  pager: { state: KeysetPageState; hrefFor: (over: PagerHrefOver) => string };
  tableWrap?: (table: ReactNode) => ReactNode;
};

const TONE_CLS = {
  error: 'bg-red-50/70 dark:bg-red-500/10',
  warning: 'bg-amber-50/70 dark:bg-amber-500/10',
  muted: 'text-muted-foreground',
} as const;

export function StatutoryDetailListing<R>(p: StatutoryDetailListingProps<R>) {
  const table = (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{p.caption}</caption>
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {p.columns.map((c) => (
              <th key={c.key} scope="col" className={`px-4 py-2 font-medium ${c.numeric ? 'text-right' : ''}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {p.rows.length === 0 ? (
            <tr>
              <td colSpan={p.columns.length} className="px-4 py-6 text-center text-sm text-muted-foreground" data-listing-empty>
                {p.emptyText}
              </td>
            </tr>
          ) : (
            p.rows.map((r) => {
              const tone = p.rowTone?.(r);
              return (
                <tr key={p.rowKey(r)} data-listing-row={p.rowKey(r)} data-tone={tone ?? 'none'} className={tone ? TONE_CLS[tone] : undefined}>
                  {p.columns.map((c) => (
                    <td key={c.key} className={`px-4 py-2 align-top ${c.numeric ? 'text-right tabular-nums' : ''}`}>
                      {c.render(r)}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div data-statutory-detail-listing className="w-full space-y-4">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-4 monolith:border-ink">
        {/* Back FIRST, as on the form's own preview: to that preview, with the same selection. A link, so going back
            regenerates nothing and works from a pasted URL. */}
        <Link href={p.back.href} data-listing-back className={`${btnGhost} shrink-0`}>
          <span aria-hidden="true">←</span> {p.back.label}
        </Link>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight">{p.title}</h1>
          {p.subtitle && <p className="text-sm text-muted-foreground">{p.subtitle}</p>}
        </div>
      </header>

      {/* THE TOTALS LINE — exact, over the whole selection, whatever is searched or filtered below. */}
      <dl
        data-listing-totals
        className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 lg:grid-cols-5 monolith:rounded-none"
      >
        {p.totals.map((t) => (
          <div key={t.label} className="bg-card p-3">
            <dt className="text-xs text-muted-foreground">{t.label}</dt>
            <dd className="text-base font-semibold tabular-nums">{t.value}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" action={p.search.action} role="search" className="flex flex-wrap items-end gap-2">
          {p.search.hidden.map((h, i) => (
            <input key={`${h.name}-${i}`} type="hidden" name={h.name} value={h.value} />
          ))}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {p.search.label}
            <input
              type="search"
              name={p.search.name}
              defaultValue={p.search.value}
              placeholder={p.search.placeholder}
              maxLength={100}
              className={`${inputCls} w-72 max-w-full`}
            />
          </label>
          <button className={btnPrimary}>{p.search.submitLabel}</button>
          {p.search.clear && (
            <Link href={p.search.clear.href} className={btnGhost}>
              {p.search.clear.label}
            </Link>
          )}
        </form>
        {p.filters && p.filters.length > 0 && (
          <nav aria-label={p.filtersLabel} className="flex flex-wrap gap-1.5" data-listing-filters>
            {p.filters.map((f) => (
              <Link
                key={f.key}
                href={f.href}
                aria-current={f.active ? 'page' : undefined}
                data-filter={f.key}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  f.active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                {f.label}
                {f.count !== undefined && <span className="ml-1 tabular-nums opacity-80">({f.count})</span>}
              </Link>
            ))}
          </nav>
        )}
      </div>

      {p.notice}

      <div className="overflow-hidden rounded-lg border border-border bg-card monolith:rounded-none">
        <Pager state={p.pager.state} hrefFor={p.pager.hrefFor} />
        {p.tableWrap ? p.tableWrap(table) : table}
      </div>
    </div>
  );
}
