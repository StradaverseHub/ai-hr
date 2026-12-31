'use client';

/**
 * VIEW RESULTS OF ONE GENERATION RUN (boards 9e2b2778, ae9af453, a90db304 and fed8129b), manual or automatic, in the panel of
 * components/leave/generate-run-panel.tsx. In the order HR needs it: how the run ended, who failed and why, everybody it was asked for with their
 * status and the reason, and what it came to for each leave type. An automatic run lists who got leave.
 *
 * What its row holds is drawn at once; the rest is read when the panel opens, and the employees a page at a time. Every count is
 * the one stored with the run. A part the run has nothing for is left out, so a run from before those parts were recorded shows
 * what it always did.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ExportDownloadLink } from '@/components/export-download-link';
import { GeneratePeople, OlderRunPeople, PeopleFigures, type LoadPeople } from '@/components/leave/generate-people';
import { RunCount, RunStatus, recordLinkCls, useRunWords } from '@/components/leave/generate-run-words';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import { tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { formatDmyTime } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { olderRunRows } from '@/lib/leave-generation-people';
import { GENERATE_HREF } from '@/lib/leave-generation-results';
import type { GenerationPeople, GenerationPersonStatus } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';
import type { LeaveGenerationAddedPage, LeaveGenerationPeoplePage, LeaveGenerationRunRecord, LeaveGenerationRunResults } from '@/packs/leave/service';

export type ReadRun = (input: { runId: string }) => Promise<SearchAnswer<LeaveGenerationRunResults | null>>;
export type ReadAdded = (input: { runId: string; search: string; after: string | null }) => Promise<SearchAnswer<LeaveGenerationAddedPage>>;
export type ReadPeople = (input: { runId: string; status: GenerationPersonStatus | null; search: string; after: string | null }) => Promise<SearchAnswer<LeaveGenerationPeoplePage | null>>;

/** Employees shown at first of the ones who failed, and brought by each "Show more". */
const RESULTS_PAGE = 20;
const amountHead = cn(thCls, 'text-right');
const wrapCls = '[overflow-wrap:anywhere]';
const tableCls = cn('w-full text-sm [&_td]:px-3 [&_td]:py-2', wrapCls);

export function RunLog({ run }: { run: Pick<LeaveGenerationRunRecord, 'id'> }) {
  const t = useTranslations('admin.leave');
  return (
    <ExportDownloadLink href={`/admin/leave/generate/export?run=${run.id}`} className={recordLinkCls}>
      {t('generateRunsDownload')}
    </ExportDownloadLink>
  );
}

export function GenerateRunResults({
  id,
  row,
  open,
  onClose,
  read,
  readAdded,
  readPeople,
}: {
  /** From the address, so it may be anything. */
  id: string;
  /** The run as the table shows it, when it is on the page. */
  row: LeaveGenerationRunRecord | undefined;
  open: boolean;
  onClose: () => void;
  read: ReadRun;
  readAdded: ReadAdded;
  readPeople: ReadPeople;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const tSearch = useTranslations('components.pagedSearch');
  const words = useRunWords();
  // Turning a page of the records gives the action a new identity; the panel was opened with this one.
  const [ask] = useState(() => read);
  const [answer, setAnswer] = useState<Awaited<ReturnType<ReadRun>> | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A run that was going when the panel opened is read again when its row says it has ended.
  const ended = row?.status;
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
  }, [ask, id, attempt, ended]);
  const results = answer?.ok ? answer.value : null;
  const missing = answer?.ok === true && answer.value === null;
  const run = results ?? (missing ? undefined : row);
  const manual = run?.executionType === 'manual';
  /** fed8129b — the four counts, for a manual run that kept them. Its employees can be read with them. */
  const kept = manual ? run.people : null;
  const notGranted = useMemo(() => (results && !kept ? olderRunRows(results.employees) : []), [results, kept]);

  const facts: [string, ReactNode][] = run
    ? [
        [tRecords('executionType'), manual ? `${words.executionType(run)} · ${tRecords('runByName', { name: run.runBy ?? '—' })}` : words.executionType(run)],
        [tRecords('status'), <RunStatus key="status" run={run} />],
        [tRecords('employeeGroup'), words.group(run)],
        [tGenerate('types.label'), words.types(run)],
        [tGenerate('year'), run.leaveYear],
        [tRecords('month'), words.month(run) ?? '–'],
        [tRecords('startedAt'), formatDmyTime(results?.startedAt ?? run.createdAt)],
        [tRecords('finishedAt'), formatDmyTime(results?.finishedAt)],
        ...(manual
          ? ([
              [tRecords('records'), <RunCount key="records" value={run.granted} />],
              [tRecords('forfeits'), <RunCount key="forfeits" value={run.forfeits} />],
              ...(kept ? [] : [[t('generateValidationNotIncluded'), <RunCount key="out" value={run.employeesNotIncluded} />]]),
            ] as [string, ReactNode][])
          : []),
      ]
    : [];
  const figures = run && !kept && [
    { key: 'processed', label: tRecords('processed'), value: run.employeesProcessed, look: '' },
    { key: 'successful', label: tRecords('successful'), value: run.employeesPassed, look: 'text-emerald-700 dark:text-emerald-400' },
    { key: 'not_granted', label: tRecords('notGranted'), value: run.employeesFailed, look: '' },
    { key: 'failed', label: tRecords('failed'), value: run.employeesErrored, look: run.employeesErrored ? 'text-destructive' : '' },
  ];
  /** The run covers companies this reader does not have: an automatic run gives them no totals, a manual one their own companies'. */
  const partly = results !== null && results.granted === null && !results.stopped && results.status !== 'running';

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => (next ? null : onClose())}
      width="wide"
      title={tRecords('resultsTitle')}
      description={run ? words.title(run) : undefined}
      // On a phone a long translation takes a second row here, so the heading beside it keeps its room.
      headerExtra={run ? <span className="mr-2 max-w-28 text-right text-sm [overflow-wrap:anywhere] sm:max-w-none [&>a]:whitespace-normal!"><RunLog run={run} /></span> : null}
    >
      <div className="space-y-6" data-testid="generate-run-results">
        {run ? (
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3" data-testid="generate-run-facts">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className={wrapCls}>{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {kept ? <PeopleFigures people={kept} done /> : null}
        {figures ? (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {figures.map((f) => (
              <div key={f.key} className="flex min-w-0 flex-col-reverse justify-end rounded-lg border border-border px-4 py-3 [overflow-wrap:anywhere]">
                <dt className="text-xs text-muted-foreground">{f.label}</dt>
                <dd data-figure={f.key} className={cn('text-2xl font-semibold tabular-nums', f.look)}><RunCount value={f.value} /></dd>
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
            {results.status === 'running' ? (
              <p role="status" className="text-sm text-muted-foreground">{tRecords('stillRunning')}</p>
            ) : (
              <p className="text-sm text-muted-foreground">{tRecords(!partly ? 'countsAsAtRun' : kept ? 'ownCompaniesCounts' : manual ? 'ownCompaniesOlder' : 'ownCompaniesOnly')}</p>
            )}
            {results.stopped || (results.failureReason && !results.failures.length) ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm" data-testid="generate-run-stopped">
                {results.stopped ? <p className="font-medium">{words.stopped}</p> : null}
                <p>{tRecords(`stoppedReason_${results.failureReason ?? 'engine_error'}`)}</p>
                {results.reference ? <p>{tRecords('reference', { reference: results.reference })}</p> : null}
              </div>
            ) : null}
            {results.failures.length ? <Failures results={results} /> : null}
            {kept ? <People runId={results.id} people={kept} year={results.leaveYear} read={readPeople} /> : null}
            {results.totals?.types.length ? <Totals totals={results.totals} /> : null}
            {manual && !kept && !results.stopped ? (
              <section className="space-y-3">
                {notGranted.length ? (
                  <>
                    <p className="text-sm text-muted-foreground">{t('generateRunsResultsLogged')}</p>
                    <OlderRunPeople rows={notGranted} year={results.leaveYear} title={t('generateRunsResultsTitle')} />
                  </>
                ) : results.failures.length ? null : (
                  <p className="text-sm text-muted-foreground">{t('generateRunsResultsNone')}</p>
                )}
                {results.employeesNotIncluded > 0 ? (
                  <p className="text-sm text-muted-foreground">{t('generateRunsResultsNotIncluded', { count: results.employeesNotIncluded })}</p>
                ) : null}
              </section>
            ) : null}
            {results.truncated ? <p className="text-sm text-muted-foreground">{t('generateRunsResultsTruncated')}</p> : null}
            {/* The last part: it grows as its page arrives, and nothing is under it. */}
            {kept || results.status === 'running' || results.stopped ? null : <Added runId={results.id} read={readAdded} />}
          </>
        ) : null}
      </div>
    </Drawer>
  );
}

function Part({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3" data-part={name}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const Person = ({ name, code }: { name: string; code: string | null }) => (
  <>
    <span className="block font-medium">{name}</span>
    {code ? <span className="block text-xs text-muted-foreground">{code}</span> : null}
  </>
);

/** Who failed, for which leave type and why, and what to do next. */
function Failures({ results }: { results: LeaveGenerationRunResults }) {
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const [shown, setShown] = useState(RESULTS_PAGE);
  const rest = results.failures.length - shown;
  return (
    <Part title={tRecords('failedEmployees')} name="failures">
      <div className={tableWrapCls}>
        <table aria-label={tRecords('failedEmployees')} className={tableCls}>
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={thCls}>{tRecords('employee')}</th>
              <th scope="col" className={thCls}>{tRecords('leaveType')}</th>
              <th scope="col" className={thCls}>{tRecords('reason')}</th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {results.failures.slice(0, shown).map((f) => (
              <tr key={`${f.employmentId}-${f.leaveTypeId}`} data-failure={f.reason}>
                <td><Person name={f.name} code={f.employeeCode} /></td>
                <td>{f.leaveTypeName}</td>
                <td>{tRecords(`failure_${f.reason}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rest > 0 ? (
        <button type="button" onClick={() => setShown((n) => n + RESULTS_PAGE)} className={cn(recordLinkCls, 'text-sm')}>
          {tRecords('showMore', { count: Math.min(rest, RESULTS_PAGE) })}
        </button>
      ) : null}
      {results.reference ? <p className="text-sm text-muted-foreground">{tRecords('reference', { reference: results.reference })}</p> : null}
      <p className="text-sm text-muted-foreground">
        {tRecords.rich('afterFix', { link: (words) => <Link href={GENERATE_HREF} className="font-medium text-primary underline underline-offset-4">{words}</Link> })}
      </p>
    </Part>
  );
}

/** Everybody the run was asked for, with their status and why: all of them, those of one status, or the ones a search finds. */
function People({ runId, people, year, read }: { runId: string; people: GenerationPeople; year: number; read: ReadPeople }) {
  const t = useTranslations('admin.leave');
  // The panel keeps the action it was opened with, like the reads beside it.
  const [ask] = useState(() => read);
  const [filter, setFilter] = useState<GenerationPersonStatus | null>(null);
  const load = useCallback<LoadPeople>(
    async (at) => {
      const answer = await ask({ runId, ...at });
      if (!answer.ok) return answer;
      return answer.value ? { ok: true, value: answer.value } : { ok: false, error: '' };
    },
    [ask, runId],
  );
  return <GeneratePeople people={people} year={year} title={t('generateResultsTitle')} done filter={filter} onFilter={setFilter} load={load} />;
}

/** What the run came to for each leave type, and why nothing was due to the employees it did not grant. */
function Totals({ totals }: { totals: NonNullable<LeaveGenerationRunResults['totals']> }) {
  const tRecords = useTranslations('admin.leaveGenerate.records');
  const people = (count: number) => (count === 0 ? '–' : tRecords('employees', { count }));
  return (
    <>
      <Part title={tRecords('byLeaveType')} name="types">
        <div className={tableWrapCls}>
          <table aria-label={tRecords('byLeaveType')} data-wrap-headings="" className={tableCls}>
            <thead className={theadCls}>
              <tr>
                {/* On a phone the counts scroll; without a width of its own the name beside them stood one letter to a line. */}
                <th scope="col" className={cn(thCls, 'min-w-36')}>{tRecords('leaveType')}</th>
                <th scope="col" className={amountHead}>{tRecords('added')}</th>
                <th scope="col" className={amountHead}>{tRecords('daysAdded')}</th>
                <th scope="col" className={amountHead}>{tRecords('upToDate')}</th>
                <th scope="col" className={amountHead}>{tRecords('notGranted')}</th>
                <th scope="col" className={amountHead}>{tRecords('failed')}</th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {totals.types.map((x) => (
                <tr key={x.leaveTypeId} data-type={x.leaveTypeId}>
                  <td className="font-medium">{x.leaveTypeName}</td>
                  <td className={tableAmountCls}>{people(x.added)}</td>
                  <td className={tableAmountCls}>{x.days > 0 ? formatDays(x.days) : '–'}</td>
                  <td className={tableAmountCls}>{people(x.upToDate)}</td>
                  <td className={tableAmountCls}>{people(x.notGranted)}</td>
                  <td className={cn(tableAmountCls, x.failed ? 'text-destructive' : undefined)}>{people(x.failed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Part>
      {totals.notGranted.length ? (
        <Part title={tRecords('notGrantedByReason')} name="reasons">
          <div className={tableWrapCls}>
            <table aria-label={tRecords('notGrantedByReason')} className={tableCls}>
              <thead className={theadCls}>
                <tr>
                  <th scope="col" className={thCls}>{tRecords('reason')}</th>
                  <th scope="col" className={amountHead}>{tRecords('employeesHeading')}</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {totals.notGranted.map((x) => (
                  <tr key={x.reason} data-reason={x.reason}>
                    <td>{tRecords(`noDays_${x.reason}`)}</td>
                    <td className={tableAmountCls}><RunCount value={x.employees} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Part>
      ) : null}
    </>
  );
}

/** Who got leave, fifty at a time, or the ones a name or an Employee ID finds. */
function Added({ runId, read }: { runId: string; read: ReadAdded }) {
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tRecords = useTranslations('admin.leaveGenerate.records');
  // The panel keeps the action it was opened with, like the read above it.
  const [ask] = useState(() => read);
  const load = useCallback((at: { search: string; after: string | null }) => ask({ runId, ...at }), [ask, runId]);
  const list = usePagedSearch<LeaveGenerationAddedPage['rows'][number], string, LeaveGenerationAddedPage>(load);
  return (
    <Part title={tRecords('addedEmployees')} name="added">
      <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tGenerate('search')} className="max-w-sm" />
      {list.rows.length ? (
        <div className={tableWrapCls}>
          <table aria-label={tRecords('addedEmployees')} className={tableCls}>
            <thead className={theadCls}>
              <tr>
                <th scope="col" className={thCls}>{tRecords('employee')}</th>
                <th scope="col" className={thCls}>{tRecords('leaveType')}</th>
                <th scope="col" className={amountHead}>{tRecords('daysAdded')}</th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {list.rows.map((x) => (
                <tr key={x.employmentId} data-added={x.employmentId}>
                  <td><Person name={x.name} code={x.employeeCode} /></td>
                  <td>{x.leaveTypes.map((l) => `${l.name} ${formatDays(l.days)}`).join(', ')}</td>
                  <td className={tableAmountCls}>{formatDays(x.days)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <PagedSearchPager list={list} />
    </Part>
  );
}
