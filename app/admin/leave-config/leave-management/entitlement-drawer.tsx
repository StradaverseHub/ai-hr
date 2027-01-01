'use client';
/**
 * 6da9ffc4 — THE LEAVE ENTITLEMENT TAB'S TWO CLIENT ISLANDS. Plain-data props and server-rendered children only.
 *
 * OverviewFilters: the search box and the four quick filters over the server-rendered overview rows. They HIDE rows
 * on screen (the `hidden` attribute, from the facts each row carries as data attributes) and never change, re-read
 * or re-sort a figure. A pool's group heading hides with the last of its rows.
 *
 * EntitlementDrawer: the Details drawer for the open leave type (`?type=`), on the shared Drawer
 * (components/ui/drawer.tsx: Radix modal, focus trap, Escape, full screen below `lg`). The address is the state:
 * opening, switching leave type and closing are navigations, so refresh and Back keep the place. Closing returns
 * focus to the row's own Details button, whichever way the drawer was opened.
 */
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useAddressDrawer } from '@/components/leave/address-drawer';
import { Drawer } from '@/components/ui/drawer';
import { OVERVIEW_FILTERS, detailsButtonId, overviewRowVisible, type OverviewFilter, type OverviewFilterFacts } from '@/lib/leave-entitlement-overview';
import { announceWorkspaceView, WorkspaceViewLink } from './workspace-client';

const FILTER_LABEL_KEY: Record<OverviewFilter, string> = {
  all: 'filterAll', with_balance: 'filterWithBalance', zero_balance: 'filterZeroBalance', shared: 'filterShared',
};

export type FilterRow = { id: string; group: string | null; facts: OverviewFilterFacts };

/** Fixes the width of every column of the overview table, or (null) lets the rows decide again. */
function keepColumns(table: HTMLElement, widths: number[] | null) {
  const headings = table.querySelectorAll<HTMLElement>('thead th');
  // Nothing to keep where nothing is laid out, or where every row is a block of its own (1e25a432, ./folded-rows.ts).
  const keep = widths && getComputedStyle(table).display !== 'block' && widths.length === headings.length && widths.every((w) => w > 0) ? widths : null;
  table.style.tableLayout = keep ? 'fixed' : '';
  table.style.width = keep ? `${keep.reduce((sum, w) => sum + w, 0)}px` : '';
  headings.forEach((th, i) => { th.style.width = keep ? `${keep[i]}px` : ''; });
}

export function OverviewFilters({
  tableId,
  rows,
}: {
  /** The overview table these controls filter. */
  tableId: string;
  /** Each row's filter facts (the same facts the rows carry as data attributes), in table order. */
  rows: FilterRow[];
}) {
  const t = useTranslations('admin.leaveManagement');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<OverviewFilter>('all');
  const searchId = useId();
  const visible = new Set(rows.filter((r) => overviewRowVisible(r.facts, filter, search)).map((r) => r.id));
  const visibleKey = [...visible].join(',');
  const filtered = visible.size < rows.length;
  useEffect(() => {
    // Visibility only: the server-rendered rows keep every figure; a pool's heading hides with its last row.
    const table = document.getElementById(tableId);
    if (!table) return;
    const shown = new Set(visibleKey ? visibleKey.split(',') : []);
    const show = (every: boolean) => {
      const groups = new Set<string>();
      for (const row of table.querySelectorAll<HTMLTableRowElement>('tr[data-filter-row]')) {
        const on = every || shown.has(row.dataset.leaveTypeId ?? '');
        row.hidden = !on;
        if (on && row.dataset.group) groups.add(row.dataset.group);
      }
      for (const heading of table.querySelectorAll<HTMLTableRowElement>('tr[data-group-heading]')) {
        heading.hidden = !groups.has(heading.dataset.groupHeading ?? '');
      }
    };
    // 639fc85c: a column is as wide as its widest row, so the headings would slide with every letter typed; and a page that
    // gets shorter loses its scroll bar, which moves whatever stands at the right, or is scrolled back by the browser. While
    // a search or a filter hides rows, each column keeps the width and the page the height it has with all of them. Measured
    // again for new rows and when the window or the table's room changes size (1e25a432: HR hides or shows the employee list);
    // the rows come and go within one step, before anything is drawn.
    const room = table.closest<HTMLElement>('[data-filter-room]');
    const release = () => { keepColumns(table, null); if (room) room.style.minHeight = ''; };
    if (!filtered) { release(); show(true); return; }
    const hold = () => {
      release();
      show(true);
      const widths = [...table.querySelectorAll('thead th')].map((th) => th.getBoundingClientRect().width), height = room?.getBoundingClientRect().height ?? 0;
      keepColumns(table, widths);
      if (room && height > 0) room.style.minHeight = `${height}px`;
      show(false);
    };
    hold();
    window.addEventListener('resize', hold);
    const box = table.parentElement;
    let wide = box?.clientWidth;
    const watch = box && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (box.clientWidth !== wide) { wide = box.clientWidth; hold(); } }) : null;
    if (box) watch?.observe(box);
    return () => { window.removeEventListener('resize', hold); watch?.disconnect(); release(); };
  }, [tableId, visibleKey, filtered, rows]);
  const counts = { shown: visible.size, total: rows.length };

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="leave-entitlement-filters">
      <label htmlFor={searchId} className="sr-only">{t('filterSearch')}</label>
      <input
        id={searchId}
        type="search"
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
        placeholder={t('filterSearchPlaceholder')}
        aria-controls={tableId}
        data-testid="leave-entitlement-search"
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground sm:w-56"
      />
      <div role="group" aria-label={t('filterGroup')} className="flex flex-wrap gap-1">
        {OVERVIEW_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            aria-controls={tableId}
            data-filter={f}
            onClick={() => setFilter(f)}
            className={`h-8 rounded-full border px-3 text-xs font-medium ${
              filter === f ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background text-foreground hover:bg-muted dark:hover:bg-muted/40'
            }`}
          >
            {t(FILTER_LABEL_KEY[f])}
          </button>
        ))}
      </div>
      {/* 639fc85c: always there and always asking for the same room, so what is under it stays where it is. */}
      <p role="status" aria-live="polite" className="min-h-8 min-w-0 flex-1 basis-80 text-xs leading-4 text-muted-foreground sm:min-h-0" data-testid="leave-entitlement-filter-count">
        {counts.shown === 0 ? t('filterNone') : t('filterShowing', { shown: counts.shown, total: counts.total })}
      </p>
    </div>
  );
}

export type DrawerFigure = { key: string; label: string; value: string; negative?: boolean; /** Why there is a dash. */ title?: string };
export type DrawerTypeOption = { id: string; label: string; href: string };

export function EntitlementDrawer({
  open,
  typeId,
  viewYear,
  title,
  context,
  figures,
  options,
  closeHref,
  children,
}: {
  /** The server says a leave type is open (`?type=` names a row of this year's overview). */
  open: boolean;
  typeId: string | null;
  viewYear: number;
  title: string;
  /** Leave year, employee name and ID: the context the drawer keeps. */
  context: string;
  /** The row's own seven figures, as the overview prints them. */
  figures: DrawerFigure[];
  /** Every leave type with details this year, in the overview's order (the picker, Previous and Next). */
  options: DrawerTypeOption[];
  /** The workspace address without `?type=`. */
  closeHref: string;
  children: ReactNode;
}) {
  const t = useTranslations('admin.leaveManagement.details');
  const labels = { close: t('close'), previous: t('previous'), next: t('next'), picker: t('picker'), figures: t('figuresLabel') };
  const router = useRouter();
  // Closing is shown at once, and the exit animation keeps showing what the drawer held (and focus returns to ITS row).
  const { open: shownOpen, body, startClosing } = useAddressDrawer(open ? typeId : null, { typeId, title, context, figures, children });
  const returnId = body?.typeId ?? null;

  const index = typeId ? options.findIndex((o) => o.id === typeId) : -1;
  const previous = index > 0 ? options[index - 1] : null;
  const next = index >= 0 && index < options.length - 1 ? options[index + 1] : null;
  const viewKey = (id: string) => `${viewYear}|${id}`;
  const close = () => {
    startClosing();
    announceWorkspaceView(`${viewYear}|`, 'details');
    router.push(closeHref, { scroll: false });
  };
  const nav = 'inline-flex h-8 items-center gap-1 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40';

  return (
    <Drawer
      open={shownOpen}
      onOpenChange={(next) => { if (!next) close(); }}
      title={body?.title ?? ''}
      description={body?.context}
      closeLabel={labels.close}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const button = returnId ? document.getElementById(detailsButtonId(returnId)) : null;
        // 23db5843: the page stays where it is, also when the button is partly out of sight or on another row by now.
        button?.focus({ preventScroll: true });
      }}
    >
      <div className="space-y-4" data-testid="leave-entitlement-drawer" data-leave-type-id={typeId ?? undefined}>
        <div className="flex flex-wrap items-center gap-2" data-testid="leave-entitlement-drawer-nav">
          {previous ? (
            <WorkspaceViewLink href={previous.href} viewKey={viewKey(previous.id)} scope="details" scroll={false} className={nav} data-testid="leave-details-previous">
              <ChevronLeft className="size-3.5" aria-hidden />{labels.previous}
            </WorkspaceViewLink>
          ) : (
            <span aria-disabled="true" className={`${nav} pointer-events-none opacity-50`}><ChevronLeft className="size-3.5" aria-hidden />{labels.previous}</span>
          )}
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {labels.picker}
            <select
              value={typeId ?? ''}
              data-testid="leave-details-picker"
              onChange={(event) => {
                const target = options.find((o) => o.id === event.currentTarget.value);
                if (!target || target.id === typeId) return;
                announceWorkspaceView(viewKey(target.id), 'details');
                router.push(target.href, { scroll: false });
              }}
              className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
            >
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          {next ? (
            <WorkspaceViewLink href={next.href} viewKey={viewKey(next.id)} scope="details" scroll={false} className={nav} data-testid="leave-details-next">
              {labels.next}<ChevronRight className="size-3.5" aria-hidden />
            </WorkspaceViewLink>
          ) : (
            <span aria-disabled="true" className={`${nav} pointer-events-none opacity-50`}>{labels.next}<ChevronRight className="size-3.5" aria-hidden /></span>
          )}
        </div>
        <dl aria-label={labels.figures} className="grid grid-cols-2 gap-2 rounded-md border border-border bg-muted/30 p-2 sm:grid-cols-4" data-testid="leave-entitlement-drawer-figures">
          {(body?.figures ?? []).map((f) => (
            <div key={f.key} data-figure-key={f.key} className={f.key === 'available' ? 'rounded bg-muted/70 px-1' : 'px-1'}>
              <dt className="text-[11px] text-muted-foreground">{f.label}</dt>
              <dd className={`text-sm tabular-nums ${f.key === 'available' ? 'font-semibold' : ''} ${f.negative ? 'text-destructive' : 'text-foreground'}`} title={f.title}>{f.value}</dd>
            </div>
          ))}
        </dl>
        {body?.children}
      </div>
    </Drawer>
  );
}
