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
 *
 * WHAT A RUN KEPT AND WHAT IT DID NOT (fed8129b). A run made before the counts by status were kept shows who it was asked for and
 * who got leave, which its record says, and "Not recorded for earlier runs" across the others. They are never worked out afterwards.
 */
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { CompanyFilterSelect } from '@/components/company-filter-select';
import { GenerateRunResults, RunLog, type ReadAdded, type ReadPeople, type ReadRun } from '@/components/leave/generate-run-results';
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
const COLUMNS = 15;
/** The five counts of the employees chosen, and the four of the ones processed. */
const COUNTS = 9;
/** Never narrower than five figures, nor than the longest word of its heading, which is never broken in two: a longer word makes
 *  the column wider, and where there is less room than these widths ask for, a column gives up what neither needs. The widths hold
 *  every word in English, Malay and Vietnamese in the widest letters, which are the Classic look's (test/ae9af453-generate-rendered
 *  looks at every heading in the three looks and the six languages). */
const countHead = cn(thCls, 'w-13 min-w-13 text-right');
const mediumCountHead = cn(thCls, 'w-15 min-w-13 text-right');
const wideCountHead = cn(thCls, 'w-17 min-w-13 text-right');
/** The two links of a run, on one line each. Where a language's words are too long for that they go on to a second line, between
 *  words, so the column stays in view; the lines of one link are closer than the two links. Every line of the list has the same two,
 *  so all of them are as tall. A link's own padding, which the Atelier look gives it, stands in place of the cell's and not beside
 *  it: that leaves the words the same room in every look, and Malay's stay on one line. */
const linksCls = '-mx-1.5 flex flex-col items-start [overflow-wrap:normal] [&>*]:px-1.5! [&>*]:py-0.5! [&>*]:text-left [&>*]:leading-4 [&>*]:whitespace-normal!';
/** The place of the two links: at the right edge, also where the table is wider than its card and the other columns scroll, in the
 *  colour of its line so that they pass under it. Tamil is that wide at 1440 pixels in most letters, and every language is on a
 *  narrower screen; there a thin line sets the links apart from what they cover. It is drawn inside the cell, because a cell of a
 *  table with joined borders has no shadow. On a phone the links scroll with the rest, since there is no room for both. */
const linksCell = 'bg-inherit bg-clip-padding md:sticky md:right-0 before:absolute before:inset-y-0 before:left-0 before:hidden before:w-px before:bg-border md:max-[1440px]:before:block';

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
  readPeople,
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
  readPeople: ReadPeople;
  readRuns: ReadRuns;
}) {
  const t = useTranslations('admin.leave');
  const locale = useLocale();
  const linksPlace = cn(linksCell, locale === 'ta' && 'md:max-2xl:before:block');
  const tPeople = useTranslations('admin.leaveGenerate.people');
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
        {/* Fifteen columns, all of them in view beside the menu on a 1440 px screen. So the leave year, the month and the leave types
            share one, a count is as wide as five figures, the words are a little smaller, and the headings are not in capitals. A
            heading goes on to a new line between two words only; Chinese, which has no spaces, keeps the whole of it on one. Each
            column has the same width on every page of records (Leave year and types takes what is left), and the padding holds in
            every theme, so a line of two or three rows of words is never taller than ROW_HEIGHT. */}
        <table
          aria-label={t('generateRunsTitle')}
          data-wrap-headings=""
          className={cn(
            'w-full text-[13px] leading-5 [&_th]:px-1.5! [&_th]:text-[11px]! [&_th]:tracking-normal! [&_th]:normal-case! [&_th]:[overflow-wrap:normal]',
            '[&_[data-count]]:px-1! [&_td]:px-1.5! [&_td]:py-1! [&_[data-three-lines]]:py-0! [&_td]:[overflow-wrap:anywhere]',
            // Chinese only: Safari would keep Thai whole as well, which has no spaces either but does go on between its words.
            locale === 'zh' && '[&_th]:break-keep',
          )}
        >
          {/* The colour of every heading, with nothing to see through: the other headings pass under the last one. */}
          <thead className={cn(theadCls, 'bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))]')}>
            <tr className="bg-inherit">
              <th scope="col" className={cn(thCls, 'w-24 min-w-24')}>{tRecords('executedAt')}</th>
              <th scope="col" className={cn(thCls, 'w-20 min-w-20')}>{tRecords('executionType')}</th>
              <th scope="col" className={cn(thCls, 'min-w-30')}>{tRecords('yearAndTypes')}</th>
              <th scope="col" className={cn(thCls, 'w-21 min-w-21')}>{tRecords('employeeGroup')}</th>
              <th scope="col" data-count="" className={mediumCountHead}>{tRecords('selected')}</th>
              <th scope="col" data-count="" className={countHead}>{tRecords('new')}</th>
              <th scope="col" data-count="" className={mediumCountHead}>{tPeople('granted')}</th>
              <th scope="col" data-count="" className={countHead}>{tPeople('not_eligible')}</th>
              <th scope="col" data-count="" className={mediumCountHead}>{tPeople('needs_review')}</th>
              <th scope="col" data-count="" className={wideCountHead}>{tRecords('processed')}</th>
              <th scope="col" data-count="" className={wideCountHead}>{tRecords('successful')}</th>
              <th scope="col" data-count="" className={mediumCountHead}>{tRecords('notGranted')}</th>
              <th scope="col" data-count="" className={countHead}>{tRecords('failed')}</th>
              <th scope="col" className={cn(thCls, 'w-24 min-w-24')}>{tRecords('status')}</th>
              <th scope="col" className={cn(thCls, linksPlace, 'w-28 min-w-28')}><span className="sr-only">{tRecords('actions')}</span></th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((run) => (
              <tr key={run.id} data-run={run.id} data-status={run.status} style={{ height: ROW_HEIGHT }} className={run.id === openId ? 'bg-muted' : 'bg-card'}>
                <td>
                  {/* The time goes under the date, and neither is broken in two. */}
                  {formatDmyTime(run.createdAt).split(' ').map((part) => <Fragment key={part}><span className={tableDateCls}>{part}</span>{' '}</Fragment>)}
                </td>
                {/* "By hand" takes two lines in Thai, and who ran it is a third. */}
                <td data-three-lines="">
                  <span className="line-clamp-2 font-medium">{words.executionType(run)}</span>
                  {run.executionType === 'manual' ? <span className="line-clamp-1 text-xs leading-4 text-muted-foreground" title={run.runBy ?? undefined}>{run.runBy ?? '—'}</span> : null}
                </td>
                <td>
                  <span className="block truncate font-medium tabular-nums" title={words.period(run)}>{words.period(run)}</span>
                  <span className="line-clamp-2 text-xs leading-4 text-muted-foreground" title={words.types(run)}>{words.types(run)}</span>
                </td>
                <td><span className="line-clamp-2" title={words.group(run)}>{words.group(run)}</span></td>
                {run.stopped ? (
                  // No count to give: their places say why.
                  <td colSpan={COUNTS} className="text-right text-xs text-muted-foreground">{words.stopped}</td>
                ) : (
                  <>
                    <StatusCounts run={run} />
                    <td data-count="" className={tableAmountCls}><RunCount value={run.employeesProcessed} /></td>
                    <td data-count="" className={tableAmountCls}><RunCount value={run.employeesPassed} /></td>
                    <td data-count="" className={tableAmountCls}><RunCount value={run.employeesFailed} /></td>
                    <td data-count="" className={cn(tableAmountCls, run.employeesErrored ? 'font-medium text-destructive' : undefined)}><RunCount value={run.employeesErrored} /></td>
                  </>
                )}
                <td><RunStatus run={run} /></td>
                <td className={linksPlace}>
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
          readPeople={readPeople}
        />
      ) : null}
    </Card>
  );
}

/** How many were chosen, who got leave, and why the others did not. */
function StatusCounts({ run }: { run: LeaveGenerationRunRecord }) {
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const cell = (value: number | null, look?: string) => <td data-count="" className={cn(tableAmountCls, look)}><RunCount value={value} /></td>;
  const { people, employeesSelected: selected, employeesGiven: given } = run;
  // Nothing is known yet of a run that is going, and nothing is told of one that is about other companies as well.
  const running = run.status === 'running';
  const unsaid = running || selected === null;
  return (
    <>
      {cell(running ? null : selected)}
      {unsaid || people || given !== null ? cell(given, 'font-semibold') : null}
      {unsaid || people ? (
        <>
          {cell(people && people.granted)}
          {cell(people && people.notEligible)}
          {cell(people && people.needsReview)}
        </>
      ) : (
        <td colSpan={given === null ? 4 : 3} className="text-center text-xs text-muted-foreground">{tRecords('notRecorded')}</td>
      )}
    </>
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
