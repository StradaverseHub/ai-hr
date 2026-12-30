'use client';

/**
 * RECENT GENERATION RECORDS (boards ae9af453 and a90db304): every run of Generate Entitlement and every run the automatic
 * scheduler made, ten at a time, with View Results and Download Log on each. The rows, their order and who may read them are the
 * server's (core/leave-generation.ts). The figures are the ones stored when the run was made, never counted again.
 *
 * THE FOUR STEPS ABOVE KEEP THEIR PLACE. A page of records and a filter are addresses that leave the scroll and the form alone,
 * and View Results writes the run into the address without reading the page again: a link opens it, and Back closes it.
 *
 * A RUN THAT IS STILL GOING is asked for again on its own, so its row fills in and nothing around it moves.
 */
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CompanyFilterSelect } from '@/components/company-filter-select';
import { GenerateRunResults, RunLog, type ReadAdded, type ReadRun } from '@/components/leave/generate-run-results';
import { RunCount, RunStatus, recordLinkCls, useRunWords } from '@/components/leave/generate-run-words';
import type { SearchAnswer } from '@/components/paged-search';
import { Card, SectionHeader, pagerStepCls, pagerStepMutedCls, tableAmountCls, tableDateCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { formatDmyTime } from '@/lib/date-display';
import { GENERATION_RUN_PARAM, generationRunsHref, type GenerationRunsNarrowing } from '@/lib/leave-generation-results';
import { GENERATION_RUN_STATUSES } from '@/lib/leave-generation-status';
import type { ListTotal } from '@/lib/pagination';
import { cn } from '@/lib/utils';
import type { LeaveGenerationRunRecord } from '@/packs/leave/service';

type ReadRuns = (input: { runIds: string[] }) => Promise<SearchAnswer<LeaveGenerationRunRecord[]>>;

const ROW_HEIGHT = 64;
/** How often a run that is still going is asked for again. */
const RUNNING_MS = 5_000;
const COLUMNS = 12;
const amountHead = cn(thCls, 'w-20 min-w-20 text-right');
/** The four counts. */
const COUNTS = 4;
/** The two links of a run, on one line each. Where a language's words are too long for that they go on to a second line, between
 *  words, so the column stays in view; the lines of one link are closer than the two links. Every line of the list has the same two, so all of them are as tall. */
const linksCls = 'flex flex-col items-start [overflow-wrap:normal] [&>*]:py-0.5! [&>*]:text-left [&>*]:leading-4 [&>*]:whitespace-normal!';

/** The rows, with the ones that are running read again until they end. A new page of rows starts over. */
function useLiveRows(rows: readonly LeaveGenerationRunRecord[], readRuns: ReadRuns): readonly LeaveGenerationRunRecord[] {
  const [seen, setSeen] = useState<{ of: readonly LeaveGenerationRunRecord[]; by: ReadonlyMap<string, LeaveGenerationRunRecord> }>({ of: rows, by: new Map() });
  if (seen.of !== rows) setSeen({ of: rows, by: new Map() });
  const live = rows.map((run) => (seen.of === rows ? seen.by.get(run.id) : undefined) ?? run);
  const running = live.filter((run) => run.status === 'running').map((run) => run.id).join(' ');
  useEffect(() => {
    if (!running) return;
    let stale = false;
    let asking = false;
    const timer = setInterval(() => {
      if (asking) return;
      asking = true;
      readRuns({ runIds: running.split(' ') })
        .then((answer) => {
          if (stale || !answer.ok) return;
          setSeen((was) => (was.of === rows ? { of: rows, by: new Map([...was.by, ...answer.value.map((run) => [run.id, run] as const)]) } : was));
        })
        // Asked again at the next turn.
        .catch(() => undefined)
        .finally(() => {
          asking = false;
        });
    }, RUNNING_MS);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [running, rows, readRuns]);
  return live;
}

export function GenerateRecords({
  rows: given,
  size,
  from,
  total,
  previousHref,
  nextHref,
  narrowed,
  leaveType,
  readRun,
  readAdded,
  readRuns,
}: {
  rows: readonly LeaveGenerationRunRecord[];
  /** Runs on a full page. */
  size: number;
  /** The number of the first run shown. */
  from: number;
  total: ListTotal;
  previousHref: string | null;
  nextHref: string | null;
  /** What the address narrows the records to. */
  narrowed: GenerationRunsNarrowing;
  /** The name of the leave type among them. */
  leaveType: string | null;
  readRun: ReadRun;
  readAdded: ReadAdded;
  readRuns: ReadRuns;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const tPage = useTranslations('pagination');
  const words = useRunWords();
  const rows = useLiveRows(given, readRuns);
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
  const all = { value: '', label: tRecords('all') };

  return (
    <Card data-testid="generate-records">
      <SectionHeader title={t('generateRunsTitle')} />
      <div className="flex min-h-14 flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2" data-testid="generate-records-filters">
        <CompanyFilterSelect
          id="generate-records-execution"
          label={tRecords('executionType')}
          value={narrowed.executionType ?? ''}
          options={[all, { value: 'scheduler', label: tRecords('scheduler') }, { value: 'manual', label: tRecords('manual') }].map((o) => ({
            ...o,
            href: generationRunsHref({ ...narrowed, executionType: (o.value || undefined) as GenerationRunsNarrowing['executionType'] }),
          }))}
        />
        <CompanyFilterSelect
          id="generate-records-status"
          label={tRecords('status')}
          value={narrowed.status ?? ''}
          options={[all, ...GENERATION_RUN_STATUSES.map((value) => ({ value: value as string, label: words.status(value) }))].map((o) => ({
            ...o,
            href: generationRunsHref({ ...narrowed, status: (o.value || undefined) as GenerationRunsNarrowing['status'] }),
          }))}
        />
        {narrowed.leaveTypeId ? (
          <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-muted px-3 py-1 text-xs">
            <span className="min-w-0 truncate">{tRecords('onlyLeaveType', { type: leaveType ?? '—' })}</span>
            <Link
              href={generationRunsHref({ ...narrowed, leaveTypeId: undefined })}
              scroll={false}
              aria-label={tRecords('everyLeaveType')}
              title={tRecords('everyLeaveType')}
              className="rounded-full px-1 font-medium outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            >
              ×
            </Link>
          </span>
        ) : null}
      </div>
      <div className="relative overflow-x-auto border-t border-border">
        {/* `relative`: a hidden heading is positioned, and it must stay inside the table's own scroll, not widen the page. */}
        {/* Twelve columns: narrow enough that View Results, in the last, is in view beside the menu on a 1440 px screen, which is
            why the headings are not in capitals. Each has the same width on every page of records (Leave types takes what is
            left), and the padding holds in every theme, so a line of two rows of words is never taller than ROW_HEIGHT. */}
        <table
          aria-label={t('generateRunsTitle')}
          data-wrap-headings=""
          className="w-full text-sm [&_th]:px-2! [&_th]:tracking-normal! [&_th]:normal-case! [&_th]:[overflow-wrap:anywhere] [&_td]:px-2! [&_td]:py-1! [&_td]:[overflow-wrap:anywhere]"
        >
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={cn(thCls, 'w-28 min-w-28')}>{tRecords('executedAt')}</th>
              <th scope="col" className={cn(thCls, 'w-24 min-w-24')}>{tRecords('executionType')}</th>
              <th scope="col" className={cn(thCls, 'w-14 min-w-14')}>{tGenerate('year')}</th>
              <th scope="col" className={cn(thCls, 'w-23 min-w-23')}>{tRecords('month')}</th>
              <th scope="col" className={cn(thCls, 'min-w-24')}>{tGenerate('types.label')}</th>
              <th scope="col" className={cn(thCls, 'w-24 min-w-24')}>{tRecords('employeeGroup')}</th>
              <th scope="col" className={amountHead}>{tRecords('processed')}</th>
              <th scope="col" className={amountHead}>{tRecords('successful')}</th>
              <th scope="col" className={amountHead}>{tRecords('notGranted')}</th>
              <th scope="col" className={amountHead}>{tRecords('failed')}</th>
              <th scope="col" className={cn(thCls, 'w-26 min-w-26')}>{tRecords('status')}</th>
              <th scope="col" className={cn(thCls, 'w-32 min-w-32')}><span className="sr-only">{tRecords('actions')}</span></th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((run) => (
              <tr key={run.id} data-run={run.id} data-status={run.status} style={{ height: ROW_HEIGHT }} className={run.id === openId ? 'bg-muted' : undefined}>
                <td>
                  {/* The time goes under the date, and neither is broken in two. */}
                  {formatDmyTime(run.createdAt).split(' ').map((part) => <Fragment key={part}><span className={tableDateCls}>{part}</span>{' '}</Fragment>)}
                </td>
                <td>
                  <span className="line-clamp-2 font-medium">{words.executionType(run)}</span>
                  {run.executionType === 'manual' ? <span className="line-clamp-1 text-xs leading-4 text-muted-foreground" title={run.runBy ?? undefined}>{run.runBy ?? '—'}</span> : null}
                </td>
                <td className="tabular-nums">{run.leaveYear}</td>
                <td><span className="line-clamp-2">{words.month(run) ?? '–'}</span></td>
                <td><span className="line-clamp-2" title={words.types(run)}>{words.types(run)}</span></td>
                <td><span className="line-clamp-2" title={words.group(run)}>{words.group(run)}</span></td>
                {run.stopped ? (
                  // No count to give: the four places say why.
                  <td colSpan={COUNTS} className="text-right text-xs text-muted-foreground">{words.stopped}</td>
                ) : (
                  <>
                    <td className={tableAmountCls}><RunCount value={run.employeesProcessed} /></td>
                    <td className={tableAmountCls}><RunCount value={run.employeesPassed} /></td>
                    <td className={tableAmountCls}><RunCount value={run.employeesFailed} /></td>
                    <td className={cn(tableAmountCls, run.employeesErrored ? 'font-medium text-destructive' : undefined)}><RunCount value={run.employeesErrored} /></td>
                  </>
                )}
                <td><RunStatus run={run} /></td>
                <td>
                  <div className={linksCls}>
                    <button
                      type="button"
                      aria-label={`${t('generateRunsViewResults')}: ${words.title(run)}`}
                      onClick={() => view(run.id)}
                      className={recordLinkCls}
                    >
                      {t('generateRunsViewResults')}
                    </button>
                    <RunLog run={run} />
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={COLUMNS} className="h-16 text-center text-muted-foreground">
                  {narrowed.executionType || narrowed.status || narrowed.leaveTypeId ? tRecords('noneNarrowed') : t('generateRunsNone')}
                </td>
              </tr>
            ) : null}
            {/* The lines a last page is short of, each as tall as a run, so Previous and Next stay where they are. */}
            {Array.from({ length: spare }, (_, i) => (
              <tr key={i} aria-hidden style={{ height: ROW_HEIGHT }} className="invisible border-transparent!">
                <td colSpan={COLUMNS - 1} />
                <td>
                  <div className={linksCls}>
                    <button type="button" tabIndex={-1} className={recordLinkCls}>{t('generateRunsViewResults')}</button>
                    <button type="button" tabIndex={-1} className={recordLinkCls}>{t('generateRunsDownload')}</button>
                  </div>
                </td>
              </tr>
            ))}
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
      <dl className="grid gap-3 border-t border-border p-4 text-sm lg:grid-cols-3" data-testid="generate-records-meaning">
        <Meaning word={tRecords('successful')}>{tRecords('successfulMeans')}</Meaning>
        <Meaning word={tRecords('notGranted')}>{tRecords('notGrantedMeans')}</Meaning>
        <Meaning word={tRecords('failed')}>{tRecords('failedMeans')}</Meaning>
      </dl>
      {held.id ? (
        <GenerateRunResults
          key={`${held.id}-${held.n}`}
          id={held.id}
          row={rows.find((r) => r.id === held.id)}
          open={openId !== null}
          onClose={close}
          read={readRun}
          readAdded={readAdded}
        />
      ) : null}
    </Card>
  );
}

function Meaning({ word, children }: { word: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-border px-4 py-3 [overflow-wrap:anywhere]">
      <dt className="font-medium">{word}</dt>
      <dd className="text-muted-foreground">{children}</dd>
    </div>
  );
}
