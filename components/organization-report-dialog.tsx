'use client';

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import { exportFilename } from '@/lib/export-download';
import { STATUTORY_AUTHORITIES } from '@/lib/statutory-authorities';
import {
  ALWAYS_FIELDS, DEFAULT_FIELDS, PREVIEW_ROWS, REPORT_GROUPS, availableReportFields, normalizeReportFields,
  reportColumns, type OrganizationReportPreview, type ReportFieldKey, type ReportGroup,
} from '@/lib/organization-report';

/**
 * Board c8fceddc — the Organisation report window on the Organization screen.
 *
 * Tick boxes in the company Edit page's three groups (General, Bank Account, Statutory), each with its own Select
 * all / Deselect all and a count, plus Select all fields / Deselect all fields for everything. Preview draws the
 * first 100 rows of the SAME builder the file uses (GET /admin/organization/report); once shown it follows every
 * tick. Download posts the same fields and filters and saves the .xls the route returns.
 *
 * The filters are the ones the screen has APPLIED (its address), handed down by the page — never the half-edited
 * inputs of its filter form — and `companyCount` is the screen's own total across all pages, so "N companies
 * match" here is the number the screen's header shows. The page renders this only for someone who may open the
 * company Edit pages; the route checks that again on every request.
 */
export type OrganizationReportFilters = { q?: string; status?: string; statutory?: string; sort?: string };

const ENDPOINT = '/admin/organization/report';
const GROUP_TITLE: Record<ReportGroup, string> = { general: 'tabGeneral', bank: 'tabBankAccount', statutory: 'tabStatutory' };

type PreviewState =
  | { kind: 'idle' }
  | { kind: 'loading'; previous: OrganizationReportPreview | null }
  | { kind: 'ready'; preview: OrganizationReportPreview }
  | { kind: 'error'; message: string };

function previewUrl(fields: readonly ReportFieldKey[], filters: OrganizationReportFilters): string {
  const p = new URLSearchParams();
  p.set('fields', fields.join(','));
  for (const key of ['q', 'status', 'statutory', 'sort'] as const) if (filters[key]) p.set(key, filters[key]!);
  return `${ENDPOINT}?${p.toString()}`;
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === 'string' && body.error && body.error !== 'forbidden' ? body.error : fallback;
  } catch {
    return fallback;
  }
}

const reducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Plan revision 4 — the preview table scrolls in ONE box of its own, on both axes, with a bounded height, so its
 * horizontal scroll bar stays at the bottom of that box, in view, however many of the 100 rows there are.
 *
 * - The header cells stick to the top; Company code and Legal name (ALWAYS_FIELDS, always the first two columns of
 *   the one row builder) stick to the left, the second offset by the first's measured width, so every value still
 *   shows its company. Long legal names wrap inside a capped width rather than letting the pinned pair fill a phone.
 * - `.report-scroll` (app/globals.css) draws a thicker, always-shown bar in this box only; the global rule is untouched.
 * - Scroll left / Scroll right, the "Columns a–b of n" counter and the edge fades work where a browser hides its bars.
 *
 * Everything here is arithmetic on LAYOUT (widths and scroll offsets), never on report data. The rows, the columns
 * and the .xls file are exactly as revision 3 built them.
 */
const PINNED_COLUMNS = ALWAYS_FIELDS.length;
/** Legal name, the second pinned column: its text wraps inside a capped width. */
const NAME_COLUMN = 1;
/** One press scrolls most of the columns' visible width, so the last column seen stays in view for orientation. */
const SCROLL_STEP = 0.9;

type ScrollView = Readonly<{
  atStart: boolean;
  atEnd: boolean;
  /** 1-based first and last columns in view. */
  from: number;
  to: number;
  /** Left offset of each pinned column, and their total width. */
  pins: readonly number[];
  pinnedWidth: number;
  /** The box's own vertical and horizontal bars, so the edge fades sit inside them. */
  barRight: number;
  barBottom: number;
}>;

/**
 * Reads the box and the header cells. A column counts as in view when its box crosses the part of the viewport that
 * the pinned columns do not cover. While nothing is hidden to the left the range starts at 1, because the pinned
 * columns lead it; once scrolled it names the scrolling columns in view.
 */
function measureView(box: HTMLElement, table: HTMLTableElement | null, total: number): ScrollView {
  const cells = table?.tHead?.rows[0]?.cells;
  // Sub-pixel widths where the engine gives them; offsets are rounded down so the pinned cells overlap, never gap.
  const widths = cells ? Array.from(cells, (cell) => cell.getBoundingClientRect().width || cell.offsetWidth) : [];
  const pinned = Math.min(PINNED_COLUMNS, widths.length);
  const pins: number[] = [];
  let pinnedWidth = 0;
  for (let i = 0; i < pinned; i++) { pins.push(Math.floor(pinnedWidth)); pinnedWidth += widths[i]; }
  const { scrollLeft, scrollWidth, clientWidth } = box;
  let from = 1;
  let to = total;
  if (clientWidth > 0 && widths.length > 0) {
    const start = scrollLeft + pinnedWidth;
    const end = scrollLeft + clientWidth;
    let first = 0;
    let last = 0;
    let left = 0;
    widths.forEach((width, i) => {
      const right = left + width;
      if (i >= pinned && right > start + 1 && left < end - 1) { if (!first) first = i + 1; last = i + 1; }
      left = right;
    });
    if (!first) { from = 1; to = pinned; } else { from = first === pinned + 1 ? 1 : first; to = last; }
  }
  return {
    atStart: scrollLeft <= 1,
    atEnd: scrollLeft + clientWidth >= scrollWidth - 1,
    from, to, pins, pinnedWidth,
    barRight: Math.max(0, box.offsetWidth - clientWidth - 2 * box.clientLeft),
    barBottom: Math.max(0, box.offsetHeight - box.clientHeight - 2 * box.clientTop),
  };
}

const sameNumbers = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Keep the current object (and its `pins` array) when nothing changed, so scrolling re-renders only the toolbar. */
function settle(current: ScrollView, next: ScrollView): ScrollView {
  const pins = sameNumbers(current.pins, next.pins) ? current.pins : next.pins;
  const same = pins === current.pins
    && (Object.keys(next) as (keyof ScrollView)[]).every((key) => key === 'pins' || current[key] === next[key]);
  return same ? current : { ...next, pins };
}

/** The 100-row table. Memoised: a scroll changes the toolbar, never these cells; only a new preview or pin offset does. */
const PreviewGrid = memo(function PreviewGrid({
  preview,
  pins,
  tableRef,
}: {
  preview: OrganizationReportPreview;
  pins: readonly number[];
  tableRef: RefObject<HTMLTableElement | null>;
}) {
  const pinned = Math.min(PINNED_COLUMNS, preview.headers.length);
  const stuck = (i: number) => (i < pinned ? { left: pins[i] ?? 0 } : undefined);
  return (
    <table ref={tableRef} className="min-w-full border-separate border-spacing-0 text-xs" data-testid="organization-report-preview">
      <thead className="text-left">
        <tr>
          {preview.headers.map((h, i) => (
            <th
              key={i}
              scope="col"
              data-group={preview.groups[i]}
              style={stuck(i)}
              className={cn(
                'sticky top-0 whitespace-nowrap border-b border-border bg-muted px-2 py-1.5 align-bottom font-semibold',
                i < pinned ? 'z-30' : 'z-20',
                i === pinned - 1 && 'border-r',
              )}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="[&>tr:last-child>td]:border-b-0">
        {preview.rows.map((row, r) => (
          <tr key={r}>
            {row.map((v, c) => (
              <td
                key={c}
                style={stuck(c)}
                className={cn('whitespace-nowrap border-b border-border px-2 py-1', c < pinned && 'sticky z-10 bg-popover', c === pinned - 1 && 'border-r')}
              >
                {c === NAME_COLUMN ? <span className="block max-w-[min(16rem,40vw)] whitespace-normal">{v ?? ''}</span> : (v ?? '')}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
});

const FADE = 'pointer-events-none absolute z-40 w-6 from-foreground/15 to-transparent transition-opacity duration-150';

function ReportPreviewTable({ preview }: { preview: OrganizationReportPreview }) {
  const t = useTranslations('admin.organization');
  const boxId = useId();
  const box = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const total = preview.headers.length;
  const [view, setView] = useState<ScrollView>(() => ({
    atStart: true, atEnd: true, from: 1, to: total, pins: [], pinnedWidth: 0, barRight: 0, barBottom: 0,
  }));

  const measure = useCallback(() => {
    const el = box.current;
    if (el) setView((current) => settle(current, measureView(el, table.current, total)));
  }, [total]);

  // A new preview (other ticks, other widths) is measured before it paints; resizes and font loads re-measure.
  useLayoutEffect(() => { measure(); }, [measure, preview]);
  useEffect(() => {
    const el = box.current;
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
    if (el) observer?.observe(el);
    if (table.current) observer?.observe(table.current);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  const range = t('report.columnsRange', { single: view.from === view.to ? 'yes' : 'no', from: view.from, to: view.to, total });
  // Screen readers hear the counter once scrolling settles, not on every frame of it.
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(range), 600);
    return () => clearTimeout(timer);
  }, [range]);

  const scrollColumns = (direction: -1 | 1) => {
    const el = box.current;
    if (!el) return;
    // "One screen-width" is the width the scrolling columns get: the box less the pinned columns.
    const { pinnedWidth } = measureView(el, table.current, total);
    const visible = Math.max(el.clientWidth - pinnedWidth, el.clientWidth / 4);
    const left = direction * Math.round(visible * SCROLL_STEP);
    const max = el.scrollWidth - el.clientWidth;
    const target = Math.min(max, Math.max(0, el.scrollLeft + left));
    if (typeof el.scrollBy === 'function') el.scrollBy({ left, behavior: reducedMotion() ? 'auto' : 'smooth' });
    else el.scrollLeft = target;
    // The press that reaches an edge disables its own button; keep keyboard focus in the preview instead of losing it.
    if (target <= 1 || target >= max - 1) el.focus({ preventScroll: true });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" aria-controls={boxId} disabled={view.atStart} onClick={() => scrollColumns(-1)}>
          <ChevronLeft aria-hidden="true" className="size-4" />
          <span className="max-sm:sr-only">{t('report.scrollLeft')}</span>
        </Button>
        <Button type="button" variant="outline" size="sm" aria-controls={boxId} disabled={view.atEnd} onClick={() => scrollColumns(1)}>
          <span className="max-sm:sr-only">{t('report.scrollRight')}</span>
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
        <span data-testid="organization-report-columns" className="rounded bg-accent px-2 py-0.5 text-xs font-semibold tabular-nums text-accent-foreground">
          {range}
        </span>
        <span aria-live="polite" aria-atomic="true" className="sr-only" data-testid="organization-report-columns-live">{announced}</span>
      </div>
      <div className="relative">
        <div
          ref={box}
          id={boxId}
          role="region"
          tabIndex={0}
          aria-label={t('report.previewRegionLabel', { columns: total, shown: preview.rows.length, rows: preview.rowCount })}
          onScroll={measure}
          data-testid="organization-report-scroller"
          className="report-scroll max-h-[max(12rem,min(60dvh,calc(100dvh-22rem)))] overflow-auto rounded-md border border-border"
        >
          <PreviewGrid preview={preview} pins={view.pins} tableRef={table} />
        </div>
        <div
          aria-hidden="true"
          data-testid="organization-report-fade-start"
          data-shown={!view.atStart}
          className={cn(FADE, 'bg-gradient-to-r', view.atStart ? 'opacity-0' : 'opacity-100')}
          style={{ left: 1 + view.pinnedWidth, top: 1, bottom: 1 + view.barBottom }}
        />
        <div
          aria-hidden="true"
          data-testid="organization-report-fade-end"
          data-shown={!view.atEnd}
          className={cn(FADE, 'bg-gradient-to-l', view.atEnd ? 'opacity-0' : 'opacity-100')}
          style={{ right: 1 + view.barRight, top: 1, bottom: 1 + view.barBottom }}
        />
      </div>
    </>
  );
}

export function OrganizationReportDialog({
  filters,
  companyCount,
  payrollOn,
}: {
  filters: OrganizationReportFilters;
  companyCount: number;
  payrollOn: boolean;
}) {
  const t = useTranslations('admin.organization');
  const [open, setOpen] = useState(false);
  const offered = useMemo(() => availableReportFields({ payrollOn }), [payrollOn]);
  const [selected, setSelected] = useState<ReadonlySet<ReportFieldKey>>(() => new Set([...ALWAYS_FIELDS, ...DEFAULT_FIELDS]));
  const [preview, setPreview] = useState<PreviewState>({ kind: 'idle' });
  const [failure, setFailure] = useState<string | null>(null);
  const shown = useRef(false);
  const request = useRef<AbortController | null>(null);
  const previewSection = useRef<HTMLElement>(null);
  const reveal = useRef(false);

  const fields = useMemo(() => normalizeReportFields([...selected]), [selected]);
  const optionalTicked = fields.some((k) => !ALWAYS_FIELDS.includes(k));
  const columnCount = useMemo(() => reportColumns(fields).length, [fields]);
  const empty = companyCount === 0;
  const canRun = optionalTicked && !empty;
  const ready = preview.kind === 'ready' ? preview.preview : preview.kind === 'loading' ? preview.previous : null;
  const tooMany = ready?.tooMany === true;

  const load = useCallback(async (keys: readonly ReportFieldKey[]) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPreview((current) => ({ kind: 'loading', previous: current.kind === 'ready' ? current.preview : current.kind === 'loading' ? current.previous : null }));
    try {
      const response = await fetch(previewUrl(keys, filters), { cache: 'no-store', redirect: 'error', signal: controller.signal });
      if (!response.ok) {
        setPreview({ kind: 'error', message: await errorMessage(response, t('report.failed')) });
        return;
      }
      const body = (await response.json()) as OrganizationReportPreview;
      if (!controller.signal.aborted) setPreview({ kind: 'ready', preview: body });
    } catch {
      if (!controller.signal.aborted) setPreview({ kind: 'error', message: t('report.failed') });
    }
  }, [filters, t]);

  // Once a preview is on screen it follows the ticks: a short pause, then the latest selection only.
  useEffect(() => {
    if (!shown.current) return;
    if (!canRun) { request.current?.abort(); setPreview({ kind: 'idle' }); return; }
    const timer = setTimeout(() => { void load(fields); }, 300);
    return () => clearTimeout(timer);
  }, [fields, canRun, load]);
  useEffect(() => () => request.current?.abort(), []);

  // Below the two-column layout the field groups sit above the preview: once Preview has drawn the table, bring the
  // preview to the top of the window. Only after a press of Preview, never when a tick refreshes it.
  useEffect(() => {
    if (preview.kind === 'error') reveal.current = false;
    if (preview.kind !== 'ready' || !reveal.current) return;
    reveal.current = false;
    const wide = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 64rem)').matches;
    if (!wide) previewSection.current?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [preview.kind]);

  const runPreview = () => {
    if (!canRun) return;
    shown.current = true;
    reveal.current = true;
    setFailure(null);
    void load(fields);
  };

  const toggle = (key: ReportFieldKey, on: boolean) => {
    if (ALWAYS_FIELDS.includes(key)) return;
    setFailure(null);
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(key); else next.delete(key);
      return next;
    });
  };
  const setMany = (keys: readonly ReportFieldKey[], on: boolean) => {
    setFailure(null);
    setSelected((current) => {
      const next = new Set(current);
      for (const key of keys) if (!ALWAYS_FIELDS.includes(key)) { if (on) next.add(key); else next.delete(key); }
      return next;
    });
  };

  const download = async () => {
    if (!canRun || tooMany) return;
    setFailure(null);
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields, ...filters }),
        cache: 'no-store',
        redirect: 'error',
      });
      const name = response.ok ? exportFilename(response.headers.get('content-disposition')) : null;
      if (!response.ok || !name) {
        setFailure(await errorMessage(response, t('report.failed')));
        return;
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = name;
      document.body.append(link);
      try { link.click(); } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
      toast.success(t('report.downloadReady', { name }));
    } catch {
      setFailure(t('report.failed'));
    }
  };

  const statusLabel = filters.status === 'active' ? t('statusActive') : filters.status === 'archived' ? t('statusArchived') : t('allStatuses');
  const statutoryLabel = filters.statutory === 'complete' || filters.statutory === 'missing' || filters.statutory === 'not_required'
    ? t(`registration.${filters.statutory}`) : t('registration.all');
  const search = filters.q?.trim();
  const bodies = STATUTORY_AUTHORITIES.map((a) => t(`authority_${a}` as never)).join(', ');
  const allOptional = offered.filter((f) => !f.always).map((f) => f.key);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button type="button" variant="secondary" data-tour="people-org-export">
          {t('report.exportButton')}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          data-testid="organization-report-dialog"
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[calc(100%-2rem)] max-w-7xl -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
        >
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <Dialog.Title className="text-base font-semibold">{t('report.title')}</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="text-sm text-muted-foreground hover:text-foreground">{t('close')}</button>
            </Dialog.Close>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
              <p data-testid="organization-report-filters">
                {t('report.filtersApplied')}{' '}
                {search ? t('report.filterSearch', { q: search }) : t('report.filterNoSearch')}
                {' · '}{t('colStatus')}: {statusLabel}
                {' · '}{t('registration.column')}: {statutoryLabel}
                {' · '}<strong>{t('report.companiesMatch', { count: companyCount })}</strong>
              </p>
              <span className="flex gap-3 text-xs">
                <button type="button" className="text-primary hover:underline" onClick={() => setMany(allOptional, true)}>{t('report.selectAllFields')}</button>
                <button type="button" className="text-primary hover:underline" onClick={() => setMany(allOptional, false)}>{t('report.deselectAllFields')}</button>
              </span>
            </div>

            {empty && <p role="status" className="mx-5 mt-3 rounded-md border border-border px-3 py-2 text-sm">{t('report.empty')}</p>}
            {!empty && !optionalTicked && <p role="status" className="mx-5 mt-3 rounded-md border border-border px-3 py-2 text-sm">{t('report.needField')}</p>}
            {tooMany && ready && (
              <p role="alert" className="mx-5 mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                {t('report.tooMany', { count: ready.rowCount, limit: ready.rowLimit })}
              </p>
            )}
            {failure && <p role="alert" className="mx-5 mt-3 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{failure}</p>}

            <div className="grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
              <div className="space-y-3">
                {REPORT_GROUPS.map((group) => {
                  const defs = offered.filter((f) => f.group === group);
                  const ticked = defs.filter((f) => selected.has(f.key)).length;
                  const optional = defs.filter((f) => !f.always).map((f) => f.key);
                  return (
                    <details key={group} open className="rounded-md border border-border" data-report-group={group}>
                      <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
                        <span className="font-semibold">{t(GROUP_TITLE[group] as never)}</span>
                        <span className="text-xs text-muted-foreground" data-testid={`organization-report-count-${group}`}>
                          · {t('report.groupCount', { selected: ticked, total: defs.length })}
                        </span>
                        <span className="ml-auto flex gap-2 text-xs">
                          <button type="button" className="text-primary hover:underline" onClick={(e) => { e.preventDefault(); setMany(optional, true); }}>
                            {t('report.selectAll')}
                          </button>
                          <button type="button" className="text-primary hover:underline" onClick={(e) => { e.preventDefault(); setMany(optional, false); }}>
                            {t('report.deselectAll')}
                          </button>
                        </span>
                      </summary>
                      <div className="space-y-2 border-t border-border px-3 py-2">
                        {group === 'bank' && (
                          <p className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                            {t('report.bankSensitive')}
                          </p>
                        )}
                        <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                          {defs.map((f) => {
                            const label = t(f.labelKey as never);
                            return (
                              <label key={f.key} className="flex items-start gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  className="mt-0.5"
                                  name={f.key}
                                  checked={selected.has(f.key)}
                                  disabled={f.always === true}
                                  onChange={(e) => toggle(f.key, e.currentTarget.checked)}
                                />
                                <span>{f.always ? t('report.always', { label }) : label}</span>
                              </label>
                            );
                          })}
                        </div>
                        {group === 'bank' && <p className="text-xs text-muted-foreground">{t('report.bankRowsHelp')}</p>}
                        {group === 'statutory' && <p className="text-xs text-muted-foreground">{t('report.statutoryHelp', { bodies })}</p>}
                      </div>
                    </details>
                  );
                })}
              </div>

              <section ref={previewSection} aria-label={t('report.previewTitle')} className="min-w-0 scroll-mt-4 space-y-2">
                {preview.kind === 'idle' && (
                  <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                    {t('report.previewIdle', { limit: PREVIEW_ROWS })}
                  </p>
                )}
                {preview.kind === 'error' && <p role="alert" className="text-sm text-destructive">{preview.message}</p>}
                {preview.kind === 'loading' && !preview.previous && <p role="status" className="text-sm text-muted-foreground">{t('report.previewLoading')}</p>}
                {ready && (
                  <div className={cn('space-y-2', preview.kind === 'loading' && 'opacity-60')} aria-busy={preview.kind === 'loading'}>
                    <p className="text-sm" data-testid="organization-report-caption">
                      <span className="mr-2 rounded bg-muted px-1.5 py-0.5 text-xs">{t('report.oneSheet')}</span>
                      {t('report.previewCaption', {
                        shown: ready.rows.length, rows: ready.rowCount, companies: ready.companyCount, columns: ready.columnCount,
                      })}
                    </p>
                    <ReportPreviewTable preview={ready} />
                    {ready.rowCount > ready.rows.length && (
                      <p className="text-xs text-muted-foreground">{t('report.moreRows', { count: ready.rowCount - ready.rows.length })}</p>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
            <p className="text-xs text-muted-foreground" data-testid="organization-report-footer">
              {t('report.footer', { fields: fields.length, columns: columnCount })}
              {ready && !empty && optionalTicked ? <> · {t('report.footerRows', { rows: ready.rowCount })}</> : null}
              {' · '}{t('report.footerFormat')}
            </p>
            <div className="flex gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="outline">{t('report.cancel')}</Button>
              </Dialog.Close>
              <Button type="button" variant="secondary" disabled={!canRun} onClick={runPreview}>{t('report.preview')}</Button>
              <Button type="button" disabled={!canRun || tooMany} onClick={download} pendingLabel={t('report.downloading')}>
                {t('report.download')}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
