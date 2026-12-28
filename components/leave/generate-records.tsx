'use client';

/**
 * RECENT GENERATION RECORDS (board ae9af453): every Generate Entitlement run ever made, ten at a time, with View Results and
 * Download Log on each. The rows, their order and who may read them are the server's (core/leave-generation.ts). The figures are
 * the ones stored when the run was made, never counted again.
 *
 * THE FOUR STEPS ABOVE KEEP THEIR PLACE. A page of records is a link that leaves the scroll and the form alone, and View Results
 * writes the run into the address without reading the page again: a link opens it, and Back closes it.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { ExportDownloadLink } from '@/components/export-download-link';
import { GenerateResultsList } from '@/components/leave/generate-results-list';
import type { SearchAnswer } from '@/components/paged-search';
import { Card, SectionHeader, pagerStepCls, pagerStepMutedCls, tableAmountCls, tableDateCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { formatDmyTime } from '@/lib/date-display';
import { generationMonthName } from '@/lib/leave-generation-month';
import { GENERATION_RUN_PARAM, runResultRows } from '@/lib/leave-generation-results';
import type { ListTotal } from '@/lib/pagination';
import { cn } from '@/lib/utils';
import type { LeaveGenerationRunRecord, LeaveGenerationRunResults } from '@/packs/leave/service';

type ReadRun = (input: { runId: string }) => Promise<SearchAnswer<LeaveGenerationRunResults | null>>;

const ROW_HEIGHT = 64;
/** Employees on a page of View Results. */
const RESULTS_PAGE = 20;
const amountHead = cn(thCls, 'w-19 min-w-19 text-right');
const linkCls = 'whitespace-nowrap font-medium text-primary underline underline-offset-4 hover:no-underline';

/** The words of a run, the same in the table and in its panel. */
function useRunWords() {
  const t = useTranslations('admin.leave');
  const tMonth = useTranslations('admin.leaveGenerate.month');
  const locale = useLocale();
  /** "until September", or null for a run without a month. */
  const until = (run: LeaveGenerationRunRecord) => (run.untilMonth == null ? null : tMonth('until', { month: generationMonthName(run.untilMonth, locale) }));
  return {
    until,
    title: (run: LeaveGenerationRunRecord) =>
      `${[t('generateRunsHeading', { year: run.leaveYear }), until(run)].filter(Boolean).join(', ')} · ${formatDmyTime(run.createdAt)}`,
    types: (run: LeaveGenerationRunRecord) => (run.leaveTypes === null ? t('generateReviewAllTypes') : run.leaveTypes.join(', ') || '—'),
    method: (run: LeaveGenerationRunRecord) => (run.targetMode === 'individual' ? t('adjustmentsByIndividual') : t('adjustmentsByCriteria')),
  };
}

function DownloadLog({ run }: { run: LeaveGenerationRunRecord }) {
  const t = useTranslations('admin.leave');
  return (
    <ExportDownloadLink href={`/admin/leave/generate/export?run=${run.id}`} className={linkCls}>
      {t('generateRunsDownload')}
    </ExportDownloadLink>
  );
}

export function GenerateRecords({
  rows,
  size,
  from,
  total,
  previousHref,
  nextHref,
  readRun,
}: {
  rows: readonly LeaveGenerationRunRecord[];
  /** Runs on a full page. */
  size: number;
  /** The number of the first run shown. */
  from: number;
  total: ListTotal;
  previousHref: string | null;
  nextHref: string | null;
  readRun: ReadRun;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const tPage = useTranslations('pagination');
  const words = useRunWords();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get(GENERATION_RUN_PARAM) || null;
  /** What the panel holds, kept while it slides out. `n` makes every opening a fresh one. */
  const [held, setHeld] = useState({ id: openId, n: 0 });
  if (openId !== null && openId !== held.id) setHeld({ id: openId, n: held.n + 1 });
  /** The panel was opened here, so closing it is a step back. */
  const opened = useRef(false);

  const addressWith = (id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set(GENERATION_RUN_PARAM, id);
    else next.delete(GENERATION_RUN_PARAM);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const view = (id: string) => {
    setHeld((h) => ({ id, n: h.n + 1 }));
    opened.current = true;
    window.history.pushState(null, '', addressWith(id));
  };
  const close = () => {
    if (opened.current) window.history.back();
    else window.history.replaceState(null, '', addressWith(null));
    opened.current = false;
  };

  const spare = previousHref || nextHref ? size - rows.length : 0;
  const step = (href: string | null, label: string) =>
    href ? <Link href={href} scroll={false} className={pagerStepCls}>{label}</Link> : <span className={pagerStepMutedCls}>{label}</span>;

  return (
    <Card data-testid="generate-records">
      <SectionHeader title={t('generateRunsTitle')} />
      <div className="relative overflow-x-auto">
        {/* `relative`: a hidden heading is positioned, and it must stay inside the table's own scroll, not widen the page. */}
        {/* Twelve columns: narrow enough that View Results, in the last, is in view beside the menu on a 1440 px screen. Each has
            the same width on every page of records (Leave types takes what is left, and gives the leave year room for its month), and the padding holds in every theme, so a
            line of two rows of words is never taller than ROW_HEIGHT. */}
        <table
          aria-label={t('generateRunsTitle')}
          data-wrap-headings=""
          className="w-full text-sm [&_th]:px-2! [&_td]:px-2! [&_td]:py-1! [&_td]:[overflow-wrap:anywhere]"
        >
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={cn(thCls, 'w-31 min-w-31')}>{tRecords('madeAt')}</th>
              <th scope="col" className={cn(thCls, 'w-26 min-w-26')}>{tRecords('runBy')}</th>
              <th scope="col" className={cn(thCls, 'w-22 min-w-22')}>{tGenerate('year')}</th>
              <th scope="col" className={cn(thCls, 'min-w-26')}>{tGenerate('types.label')}</th>
              <th scope="col" className={cn(thCls, 'w-24 min-w-24')}>{t('adjustmentsSelectionMethod')}</th>
              <th scope="col" className={amountHead}>{tRecords('selected')}</th>
              <th scope="col" className={amountHead}>{t('generateResultStatus_granted_plain')}</th>
              <th scope="col" className={amountHead}>{t('generateValidationNotGranted')}</th>
              <th scope="col" className={amountHead}>{t('generateValidationNotIncluded')}</th>
              <th scope="col" className={amountHead}>{tRecords('records')}</th>
              <th scope="col" className={amountHead}>{tRecords('forfeits')}</th>
              <th scope="col" className={cn(thCls, 'w-24')}><span className="sr-only">{tRecords('actions')}</span></th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((run) => (
              <tr key={run.id} data-run={run.id} style={{ height: ROW_HEIGHT }} className={run.id === openId ? 'bg-muted' : undefined}>
                <td>
                  {/* The time goes under the date, and neither is broken in two. */}
                  {formatDmyTime(run.createdAt).split(' ').map((part) => <Fragment key={part}><span className={tableDateCls}>{part}</span>{' '}</Fragment>)}
                </td>
                <td><span className="line-clamp-2" title={run.runBy ?? undefined}>{run.runBy ?? '—'}</span></td>
                <td className="tabular-nums">
                  {run.leaveYear}
                  {words.until(run) ? <span className="line-clamp-2 text-xs leading-4 whitespace-normal text-muted-foreground" title={words.until(run) ?? undefined}>{words.until(run)}</span> : null}
                </td>
                <td><span className="line-clamp-2" title={words.types(run)}>{words.types(run)}</span></td>
                <td><span className="line-clamp-2" title={words.method(run)}>{words.method(run)}</span></td>
                <td className={tableAmountCls}>{run.employeesSelected}</td>
                <td className={tableAmountCls}>{run.employeesPassed}</td>
                <td className={tableAmountCls}>{run.employeesFailed}</td>
                <td className={tableAmountCls}>{run.employeesNotIncluded}</td>
                <td className={tableAmountCls}>{run.granted}</td>
                <td className={tableAmountCls}>{run.forfeits}</td>
                <td>
                  <div className="flex flex-col items-start">
                    <button
                      type="button"
                      aria-label={`${t('generateRunsViewResults')}: ${words.title(run)}`}
                      onClick={() => view(run.id)}
                      className={linkCls}
                    >
                      {t('generateRunsViewResults')}
                    </button>
                    <DownloadLog run={run} />
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={12} className="h-16 text-center text-muted-foreground">{t('generateRunsNone')}</td>
              </tr>
            ) : null}
            {spare > 0 ? (
              <tr aria-hidden>
                <td colSpan={12} style={{ height: spare * ROW_HEIGHT }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <nav aria-label={t('generateRunsTitle')} className="flex h-14 items-center justify-between gap-3 border-t border-border px-4 text-sm">
        <span className="tabular-nums text-muted-foreground" data-testid="generate-records-range">
          {rows.length === 0
            ? tPage('rangeEmpty', { total: total.count })
            : tPage(total.capped ? 'rangeCapped' : 'range', { from, to: from + rows.length - 1, total: total.count })}
        </span>
        <span className="flex gap-4">
          {step(previousHref, tPage('previous'))}
          {step(nextHref, tPage('next'))}
        </span>
      </nav>
      {held.id ? (
        <RunResults
          key={`${held.id}-${held.n}`}
          id={held.id}
          row={rows.find((r) => r.id === held.id)}
          open={openId !== null}
          onClose={close}
          read={readRun}
        />
      ) : null}
    </Card>
  );
}

/** One past run. What its row holds is drawn at once; the employees it did not grant are read when the panel opens. */
function RunResults({
  id,
  row,
  open,
  onClose,
  read,
}: {
  /** From the address, so it may be anything. */
  id: string;
  /** The run as the table shows it, when it is on the page. */
  row: LeaveGenerationRunRecord | undefined;
  open: boolean;
  onClose: () => void;
  read: ReadRun;
}) {
  const t = useTranslations('admin.leave');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const tSearch = useTranslations('components.pagedSearch');
  const words = useRunWords();
  // Turning a page of the records gives the action a new identity; the panel was opened with this one.
  const [ask] = useState(() => read);
  const [answer, setAnswer] = useState<Awaited<ReturnType<ReadRun>> | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stale = false;
    ask({ runId: id })
      .catch(() => ({ ok: false as const, error: '' }))
      .then((result) => {
        if (!stale) setAnswer(result);
      });
    return () => {
      stale = true;
    };
  }, [ask, id, attempt]);
  const results = answer?.ok ? answer.value : null;
  const missing = answer?.ok === true && answer.value === null;
  const run = results ?? (missing ? undefined : row);
  const rows = useMemo(() => (results ? runResultRows(results) : []), [results]);
  const figures = run && [
    { key: 'selected', label: t('generateValidationSelected'), value: run.employeesSelected },
    { key: 'granted', label: t('generateResultStatus_granted_plain'), value: run.employeesPassed },
    { key: 'not_granted', label: t('generateValidationNotGranted'), value: run.employeesFailed },
    { key: 'not_included', label: t('generateValidationNotIncluded'), value: run.employeesNotIncluded },
  ];

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => (next ? null : onClose())}
      width="wide"
      title={run ? words.title(run) : t('generateRunsViewResults')}
      description={run ? [tRecords('runByName', { name: run.runBy ?? '—' }), words.types(run), words.method(run)].join(' · ') : undefined}
      // On a phone a long translation takes a second row here, so the heading beside it keeps its room.
      headerExtra={run ? <span className="mr-2 max-w-28 text-right text-sm [overflow-wrap:anywhere] sm:max-w-none [&>a]:whitespace-normal!"><DownloadLog run={run} /></span> : null}
    >
      <div className="space-y-5" data-testid="generate-run-results">
        {figures ? (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {figures.map((f) => (
              <div key={f.key} className="flex min-w-0 flex-col-reverse justify-end rounded-lg border border-border px-4 py-3 [overflow-wrap:anywhere]">
                <dt className="text-xs text-muted-foreground">{f.label}</dt>
                <dd data-figure={f.key} className="text-2xl font-semibold tabular-nums">{f.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {missing ? (
          <p role="status" className="text-sm text-muted-foreground">{t('generateRunsResultsNotFound')}</p>
        ) : answer === null ? (
          <p role="status" className="text-sm text-muted-foreground">{tSearch('loading')}</p>
        ) : !answer.ok ? (
          <p role="alert" className="text-sm text-destructive">
            {answer.error || tSearch('failed')}{' '}
            <button
              type="button"
              onClick={() => {
                setAnswer(null);
                setAttempt((n) => n + 1);
              }}
              className="font-medium underline underline-offset-4"
            >
              {tSearch('retry')}
            </button>
          </p>
        ) : results ? (
          <>
            {rows.length ? (
              <>
                <p className="text-sm text-muted-foreground">{t('generateRunsResultsLogged')}</p>
                <GenerateResultsList rows={rows} year={results.leaveYear} title={t('generateRunsResultsTitle')} size={RESULTS_PAGE} />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('generateRunsResultsNone')}</p>
            )}
            {results.truncated ? <p className="text-sm text-muted-foreground">{t('generateRunsResultsTruncated')}</p> : null}
            {results.employeesNotIncluded > 0 ? (
              <p className="text-sm text-muted-foreground">{t('generateRunsResultsNotIncluded', { count: results.employeesNotIncluded })}</p>
            ) : null}
          </>
        ) : null}
      </div>
    </Drawer>
  );
}
