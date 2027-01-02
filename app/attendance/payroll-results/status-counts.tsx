'use client';

import Link from 'next/link';
import {useEffect, useState} from 'react';
import {useFormatter, useTranslations} from 'next-intl';
import {AttendanceCloseBadge} from '@/components/attendance-close-status';
import {CLOSE_STATUSES, type CloseStatus} from '@/lib/attendance-close';
import {useClosingVersion} from './close-ticks';

type Counts = Record<CloseStatus, number>;
type Answer = {counts: Counts} | {unknown: 'slow' | 'many' | 'failed'};
/** An answer that is not one of these shapes (an expired session answers with a page) counts as failed. */
async function readCounts(query: string, signal: AbortSignal): Promise<Answer> {
  const response = await fetch(`/attendance/payroll-results/statuses?${query}`, {cache: 'no-store', signal});
  const body: {counts?: Counts; unknown?: 'slow' | 'many'} = response.ok ? await response.json() : {};
  return body.counts ? {counts: body.counts} : {unknown: body.unknown ?? 'failed'};
}

/**
 * Board 77cc26d7 — the four numbers below the filters. They come after the page, so their place is there from the start: the four boxes and
 * the sentences that can stand in their place share one space as large as the largest of them, a number that is not there yet keeps its line
 * (in a narrow box it stands below its status), and nothing below ever moves. An answer
 * for an older filter is thrown away, and its numbers are never shown beside the new filter. That they are being counted is announced once.
 */
export function AttendanceCloseCounts({query, hrefs, status, max}: {query: string; hrefs: Record<CloseStatus, string>; status?: CloseStatus; max: number}) {
  const t = useTranslations('attendance.closing'), format = useFormatter();
  const [answer, setAnswer] = useState<{query: string; value: Answer} | null>(null), version = useClosingVersion();
  useEffect(() => {
    const request = new AbortController();
    readCounts(query, request.signal).catch((): Answer => ({unknown: 'failed'})).then((value) => {if (!request.signal.aborted) setAnswer({query, value});});
    return () => request.abort();
    // After closing or unlocking here the same question is asked again, and the numbers stay until the new ones are there.
  }, [query, version]);
  const shown = answer?.query === query ? answer.value : null, counts = shown && 'counts' in shown ? shown.counts : null, unknown = shown && 'unknown' in shown ? shown.unknown : null;
  const place = 'col-start-1 row-start-1';
  return (
    <div className="grid items-center px-4 pb-4" aria-busy={!shown} data-close-counts={unknown ?? (counts ? 'shown' : 'loading')}>
      <p role="status" className="sr-only">{answer ? '' : t('counts.loading')}</p>
      <nav aria-label={t('counts.title')} className={`${place} grid max-w-5xl grid-cols-2 gap-2 xl:grid-cols-4 ${unknown ? 'invisible' : ''}`}>
        {CLOSE_STATUSES.map((one) => (
          <Link key={one} href={hrefs[one]} prefetch={false} aria-current={status === one ? 'true' : undefined} data-close-count={one}
            className={`flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border px-2 py-1.5 text-sm hover:bg-muted/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${status === one ? 'border-primary' : 'border-border'}`}>
            <AttendanceCloseBadge status={one} wrap /><span className="ml-auto min-w-[6ch] text-right tabular-nums">{counts ? format.number(counts[one]) : '\u00a0'}</span>
          </Link>
        ))}
      </nav>
      {(['slow', 'many', 'failed'] as const).map((why) => <p key={why} aria-hidden={unknown !== why || undefined} className={`${place} text-sm text-muted-foreground ${unknown === why ? '' : 'invisible'}`}>{t(`counts.${why}`, {max})}</p>)}
    </div>
  );
}
