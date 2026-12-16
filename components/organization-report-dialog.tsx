'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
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

  const runPreview = () => {
    if (!canRun) return;
    shown.current = true;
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

              <section aria-label={t('report.previewTitle')} className="min-w-0 space-y-2">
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
                    <div className="overflow-x-auto rounded-md border border-border">
                      <table className="min-w-full text-xs" data-testid="organization-report-preview">
                        <thead className="bg-muted/50 text-left">
                          <tr>
                            {ready.headers.map((h, i) => (
                              <th key={i} scope="col" data-group={ready.groups[i]} className="whitespace-nowrap px-2 py-1.5 align-bottom font-semibold">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {ready.rows.map((row, r) => (
                            <tr key={r}>
                              {row.map((v, c) => <td key={c} className="whitespace-nowrap px-2 py-1">{v ?? ''}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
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
