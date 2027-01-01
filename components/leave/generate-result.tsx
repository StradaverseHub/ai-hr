'use client';

/**
 * WHAT A GENERATE ENTITLEMENT RUN CAME TO (board 470dbc9d revision 2): processed, successful and failed, and everybody it failed for
 * with the leave type, why, what to do, and a link to the exact place. The same two parts on the page once a run has ended and in View
 * Results.
 *
 * IT DECIDES NOTHING. The counts are the run's own (`resultCountOf`, lib/leave-generation-status.ts), the reasons are the ones it kept
 * (core/leave-generation-failed.ts), and where each is put right is lib/leave-generation-fix.ts. An employee is counted once, and has
 * a line for each leave type that failed, because each has its own correction.
 *
 * Whoever nothing is due to is not a failure. They are said on a line of their own, so the figures add up.
 */
import { useCallback, useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import { Button, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { generationFailedValues, generationFixHref } from '@/lib/leave-generation-fix';
import { GENERATION_PEOPLE_PAGE, type GenerationFailedRow } from '@/lib/leave-generation-people';
import { generateAgainHref } from '@/lib/leave-generation-results';
import { resultsSuccessful, resultsTotal, type GenerationResults } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';
import type { LeaveGenerationFailedPage } from '@/packs/leave/service';

export type ReadFailed = (input: { runId: string; reason: string | null; search: string; after: string | null }) => Promise<SearchAnswer<LeaveGenerationFailedPage | null>>;

/** Three lines of words, which Tamil and Thai need where English has one. */
const ROW_HEIGHT = 76;

/** Total Processed, Successful and Failed. */
export function ResultFigures({ results }: { results: GenerationResults }) {
  const tResult = useTranslations('admin.leaveGenerate.result');
  const format = useFormatter();
  const successful = resultsSuccessful(results);
  const tiles = [
    { key: 'total', label: tResult('processed'), value: resultsTotal(results), look: '' },
    { key: 'successful', label: tResult('successful'), value: successful, look: successful ? 'text-emerald-700 dark:text-emerald-400' : '', note: tResult('how', { given: results.given, already: results.already }) },
    { key: 'failed', label: tResult('failed'), value: results.failed, look: results.failed ? 'text-destructive' : '' },
  ];
  return (
    <div className="space-y-3">
      <dl data-testid="generate-results" className="grid gap-3 sm:grid-cols-3">
        {tiles.map((tile) => (
          <div key={tile.key} className="min-w-0 rounded-lg border border-border bg-card px-4 py-3 [overflow-wrap:anywhere]">
            <dt className="text-sm text-muted-foreground">{tile.label}</dt>
            <dd>
              <span data-figure={tile.key} className={cn('block text-3xl font-semibold tabular-nums', tile.look)}>{format.number(tile.value)}</span>
              {tile.note ? <span data-figure="how" className="block text-xs text-muted-foreground">{tile.note}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      {results.notApplicable > 0 ? (
        <p data-figure="not_applicable" className="text-sm text-muted-foreground">{tResult('notApplicable', { count: results.notApplicable })}</p>
      ) : null}
    </div>
  );
}

/** Whom the run failed for, by reason, a page at a time from the server, and the way to generate again for them. */
export function FailedEmployees({
  runId,
  employees,
  read,
  note,
}: {
  runId: string;
  /** How many, by the run's own count: the list is as tall as a page of them before it is read. */
  employees: number;
  read: ReadFailed;
  note?: ReactNode;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tFailed = useTranslations('admin.leaveGenerate.failed');
  const id = useId();
  // The panel keeps the action it was opened with: a page that is drawn again does not start the list again.
  const [ask] = useState(() => read);
  const [reason, setReason] = useState('');
  const load = useCallback(
    async (at: { search: string; after: string | null }): Promise<SearchAnswer<LeaveGenerationFailedPage>> => {
      const answer = await ask({ runId, reason: reason || null, ...at });
      if (!answer.ok) return answer;
      return answer.value ? { ok: true, value: answer.value } : { ok: false, error: '' };
    },
    [ask, reason, runId],
  );
  const list = usePagedSearch<GenerationFailedRow, string, LeaveGenerationFailedPage>(load);
  const page = list.page;
  const [most, setMost] = useState(Math.max(employees, 1));
  if (page && page.total.count > most) setMost(page.total.count);
  const query = list.search.trim();
  const empty = page !== null && page.rows.length === 0;
  // As tall as its first page, whatever is searched or picked out.
  const spare = Math.max(0, Math.min(GENERATION_PEOPLE_PAGE, most) - list.rows.length - (empty ? 1 : 0));
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-3" data-testid="generate-failed" data-part="failures">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h3 id={`${id}-title`} className="text-base font-semibold">{tFailed('title')}</h3>
        {/* It says how many it takes; its place is kept until that is read. */}
        {page && page.again === 0 ? null : (
          <Button asChild variant="outline" className={cn('h-auto min-h-9 whitespace-normal', !page && 'invisible')}>
            <Link href={generateAgainHref(runId)}>{tFailed('again', { count: page?.again ?? 0 })}</Link>
          </Button>
        )}
      </div>
      {page && page.again > 0 && page.again < page.employees ? (
        <p className="text-sm text-muted-foreground">{tFailed('notAgain', { count: page.employees - page.again })}</p>
      ) : null}
      {note}
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
        <select aria-label={tFailed('byReason')} value={reason} onChange={(e) => { e.stopPropagation(); setReason(e.target.value); }} className={cn(inputCls, 'sm:w-96')}>
          <option value="">{tFailed('everyReason', { count: page?.employees ?? employees })}</option>
          {(page?.reasons ?? []).map((r) => (
            <option key={r.reason} value={r.reason}>{tFailed('reasonCount', { reason: tFailed(`short_${r.reason}`), count: r.employees })}</option>
          ))}
        </select>
        <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tGenerate('search')} className="w-full sm:w-72" />
      </div>
      <div className={tableWrapCls}>
        <table aria-labelledby={`${id}-title`} aria-busy={list.busy} className="w-full min-w-[56rem] table-fixed text-sm [&_tr[data-failed]>td]:py-1.5!">
          <colgroup>
            <col className="w-[22%]" />
            <col className="w-[16%]" />
            <col className="w-[31%]" />
            <col />
          </colgroup>
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={thCls}>{t('generateIssuesEmployee')}</th>
              <th scope="col" className={thCls}>{t('generateIssuesType')}</th>
              <th scope="col" className={thCls}>{tFailed('why')}</th>
              <th scope="col" className={thCls}>{tFailed('do')}</th>
            </tr>
          </thead>
          <tbody className={cn(tbodyCls, 'transition-opacity', list.busy && 'opacity-60')}>
            {list.rows.map((row) => {
              const values = generationFailedValues(row);
              const why = tFailed(`why_${row.reason}`, values);
              const what = tFailed(`do_${row.reason}`, values);
              return (
                <tr key={`${row.employmentId}-${row.leaveTypeId ?? ''}`} data-failed={row.reason} style={{ height: ROW_HEIGHT }}>
                  <td className="px-3 align-top">
                    <span className="block truncate font-medium" title={row.name}>{row.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{row.employeeCode ?? '–'}</span>
                  </td>
                  <td className="px-3 align-top"><span className="line-clamp-3 [overflow-wrap:anywhere]">{row.leaveTypeName ?? tFailed('everyType')}</span></td>
                  <td className="px-3 align-top"><span className="line-clamp-3 [overflow-wrap:anywhere]" title={why}>{why}</span></td>
                  <td className="px-3 align-top">
                    {/* Not the class `underline`: Atelier draws such a link in a table as a small button, which here would neither look
                        like a link nor stand above its sentence, and would let a long name out of the column. */}
                    <Link href={generationFixHref(row)} title={tFailed(`link_${row.reason}`, values)} className="block truncate font-medium text-primary underline-offset-4 [text-decoration-line:underline] hover:[text-decoration-line:none]">
                      {tFailed(`link_${row.reason}`, values)}
                    </Link>
                    <span className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={what}>{what}</span>
                  </td>
                </tr>
              );
            })}
            {empty ? (
              <tr style={{ height: ROW_HEIGHT }}>
                <td colSpan={4} className="px-3 text-muted-foreground">{query ? t('generateEmployeeNoMatch', { query }) : tFailed('none')}</td>
              </tr>
            ) : null}
            {spare > 0 ? (
              <tr aria-hidden>
                <td colSpan={4} style={{ height: spare * ROW_HEIGHT }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <PagedSearchPager list={list} />
    </section>
  );
}
