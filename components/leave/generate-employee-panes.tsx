'use client';

/**
 * GENERATE ENTITLEMENT, STEP 2: how many employees the run covers and what it does for them, and who they are (boards 30c294cc
 * and 9e2b2778; the pages and the position since ae9af453, the four statuses since fed8129b).
 *
 * NEITHER COUNTS ANYTHING FOR ITSELF. Both are handed the one answered check that steps 3 and 4 show, so step 2 cannot promise a
 * number the run does not produce. The four statuses add up to every employee matched.
 *
 * THEY HOLD STILL. While a new answer is worked out the last one stays, dimmed; the words that say so, the figures and the
 * list each keep one height, whatever they hold.
 */
import { useCallback, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { codeAndPosition, useStatusWords, type LoadPeople, type PeoplePage } from '@/components/leave/generate-people';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import type { GenerationPersonRow } from '@/lib/leave-generation-people';
import { GENERATION_PERSON_STATUSES, peopleInStatus, type GenerationPeople, type GenerationPersonStatus } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';

/** What the screen knows about the rehearsal of what HR has chosen now. */
export type RehearsalState = 'ready' | 'pending' | 'failed';

/**
 * Said wherever a rehearsal failed: what to correct, or the way to ask again. The engine refuses a whole run that names somebody
 * who is not an employee (test/r289-paste-employee-code.test.ts), so with such a reference asking again cannot help.
 */
export function RehearsalFailed({ notRecognised, onRetry }: { notRecognised: number; onRetry: () => void }) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tPage = useTranslations('components.pagedSearch');
  if (notRecognised > 0) return <span className="text-destructive">{tGenerate('who.notRecognised', { count: notRecognised })}</span>;
  return (
    <span className="text-destructive">
      {t('generateMatchedUnknown')}{' '}
      <button type="button" onClick={onRetry} className="font-medium underline underline-offset-4">
        {tPage('retry')}
      </button>
    </span>
  );
}

const COUNT_LOOK: Record<GenerationPersonStatus, string> = {
  ready: 'text-emerald-700 dark:text-emerald-400',
  granted: '',
  not_eligible: '',
  needs_review: 'text-amber-700 dark:text-amber-400',
};

export function EmployeeCount({
  mode,
  people,
  state,
  failed,
  className,
}: {
  mode: 'criteria' | 'individual';
  /** The last answer for this selection method; null when there is none yet. */
  people: GenerationPeople | null;
  state: RehearsalState;
  /** What is said when it failed. */
  failed: ReactNode;
  className?: string;
}) {
  const tCount = useTranslations('admin.leaveGenerate.count');
  const t = useTranslations('admin.leave');
  const label = useStatusWords(false);
  const shown = state === 'failed' ? null : people;
  return (
    <section
      aria-label={tCount('title')}
      aria-busy={state === 'pending'}
      data-testid="generate-employee-count"
      className={cn('min-w-0 rounded-lg border border-border bg-card p-4', className)}
    >
      <h3 className="text-sm font-semibold">{tCount('title')}</h3>
      <div className={cn('transition-opacity', state === 'pending' && 'opacity-60')}>
        <p className="mt-2 flex items-baseline gap-2">
          <span data-figure="matched" className="text-3xl font-semibold tabular-nums">{shown?.total ?? '—'}</span>
          <span className="text-sm text-muted-foreground">{mode === 'criteria' ? tCount('matched') : tCount('chosen')}</span>
        </p>
        <dl className="mt-3 divide-y divide-border border-t border-border text-sm">
          {GENERATION_PERSON_STATUSES.map((status) => (
            <div key={status} className="flex items-center justify-between gap-3 py-2">
              <dt className="min-w-0">{label(status)}</dt>
              <dd data-figure={status} className={cn('shrink-0 font-semibold tabular-nums', COUNT_LOOK[status])}>{shown ? peopleInStatus(shown, status) : '—'}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p role="status" className="min-h-10 text-sm text-muted-foreground">
        {state === 'failed' ? failed : state === 'pending' ? t('adjustmentsMatchedPending') : null}
      </p>
    </section>
  );
}

/** Everyone the filters match, in name order, a page at a time from the server. The filters decide the list, so nobody can be removed here. */
export function MatchedEmployees({
  total,
  first,
  load,
  state,
  onRetry,
}: {
  /** The last answer for By criteria: how many, and the first page of them. Null when there is none yet. */
  total: number | null;
  first: PeoplePage | null;
  /** Another page of that answer, or the ones a search finds. Keep its identity while the answer is the same one. */
  load: LoadPeople;
  state: RehearsalState;
  onRetry: () => void;
}) {
  const tGenerate = useTranslations('admin.leaveGenerate');
  const t = useTranslations('admin.leave');
  const known = state === 'failed' ? null : first;
  const ask = useCallback(
    (at: { search: string; after: string | null }): Promise<SearchAnswer<PeoplePage>> =>
      first && !at.after && !at.search.trim() ? Promise.resolve({ ok: true, value: first }) : load({ ...at, status: null }),
    [first, load],
  );
  const list = usePagedSearch<GenerationPersonRow, string>(ask, known !== null);
  const query = list.search.trim();
  const shown = known === null ? [] : list.page?.rows ?? known.rows;
  return (
    <section
      aria-label={tGenerate('matched.title')}
      aria-busy={state === 'pending'}
      data-testid="generate-matched"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <h3 className="text-sm font-semibold">
        {total !== null && known !== null ? tGenerate('matched.titleCount', { count: total }) : tGenerate('matched.title')}
      </h3>
      <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tGenerate('search')} className="w-full" />
      <ul
        aria-label={tGenerate('matched.title')}
        // It scrolls, so the keyboard must be able to reach it.
        tabIndex={0}
        className={cn('h-80 divide-y divide-border overflow-y-auto rounded-md border border-border transition-opacity', (state === 'pending' || list.busy) && 'opacity-60')}
      >
        {shown.map((e) => (
          <li key={e.employmentId} className="flex min-h-12 flex-col justify-center px-3 py-1.5">
            <span className="block truncate text-sm">{e.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{codeAndPosition(e)}</span>
          </li>
        ))}
        {known !== null && list.page && shown.length === 0 ? (
          <li className="px-3 py-3 text-sm text-muted-foreground">{query ? t('generateEmployeeNoMatch', { query }) : tGenerate('matched.nobody')}</li>
        ) : null}
      </ul>
      <PagedSearchPager list={state === 'failed' ? { ...list, page: null, error: '', refresh: () => void onRetry() } : known === null ? { ...list, page: null } : list} />
    </section>
  );
}
