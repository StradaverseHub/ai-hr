'use client';

/**
 * GENERATE ENTITLEMENT, STEP 2: how many employees the run covers and what it does for them, and who they are (boards 30c294cc
 * and 9e2b2778; the four figures, the pages and the position since ae9af453).
 *
 * NEITHER COUNTS ANYTHING FOR ITSELF. Both are handed the employees of the one answered rehearsal, the list steps 3 and 4
 * read, so step 2 cannot promise a number the run does not produce. The figures add up: will get new entitlement, already
 * granted and to review are every employee matched.
 *
 * THEY HOLD STILL. While a new answer is worked out the last one stays, dimmed; the words that say so, the figures and the
 * list each keep one height, whatever they hold.
 */
import { useMemo, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { usePagedRows } from '@/components/leave/generate-rows';
import { PagedSearchBox, PagedSearchPager } from '@/components/paged-search';
import type { LeaveGenerationEmployee } from '@/core/leave-generation';
import { matchesEmployeeSearch } from '@/lib/employee-search';
import type { GenerationFigures } from '@/lib/leave-generation-results';
import { cn } from '@/lib/utils';

/** Employees on a page, in step 2 and in step 3. */
export const EMPLOYEES_PAGE = 25;

/** "CHCE0071 · Payroll Executive". */
export const codeAndPosition = (e: { employeeCode: string | null; position: string | null }) => [e.employeeCode, e.position].filter(Boolean).join(' · ');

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

export function EmployeeCount({
  mode,
  year,
  figures,
  state,
  failed,
  className,
}: {
  mode: 'criteria' | 'individual';
  year: number;
  /** The last answer for this selection method; null when there is none yet. */
  figures: GenerationFigures | null;
  state: RehearsalState;
  /** What is said when it failed. */
  failed: ReactNode;
  className?: string;
}) {
  const tCount = useTranslations('admin.leaveGenerate.count');
  const t = useTranslations('admin.leave');
  const shown = state === 'failed' ? null : figures;
  const rows = [
    { key: 'granted', label: t('generateLiveNew'), value: shown?.granted, cls: 'text-emerald-700 dark:text-emerald-400' },
    { key: 'already', label: tCount('already', { year }), value: shown?.alreadyGranted, cls: 'text-foreground' },
    { key: 'review', label: tCount('review'), value: shown?.toReview, cls: 'text-amber-700 dark:text-amber-400' },
  ];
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
          <span data-figure="matched" className="text-3xl font-semibold tabular-nums">{shown?.matched ?? '—'}</span>
          <span className="text-sm text-muted-foreground">{mode === 'criteria' ? tCount('matched') : tCount('chosen')}</span>
        </p>
        <dl className="mt-3 divide-y divide-border border-t border-border text-sm">
          {rows.map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-3 py-2">
              <dt className="min-w-0">{row.label}</dt>
              <dd data-figure={row.key} className={cn('shrink-0 font-semibold tabular-nums', row.cls)}>{row.value ?? '—'}</dd>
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

/** Everyone the filters match, in name order. The filters decide the list, so nobody can be removed here. */
export function MatchedEmployees({
  employees,
  state,
  onRetry,
}: {
  /** The last answer for By criteria; null when there is none yet. */
  employees: readonly LeaveGenerationEmployee[] | null;
  state: RehearsalState;
  onRetry: () => void;
}) {
  const tGenerate = useTranslations('admin.leaveGenerate');
  const t = useTranslations('admin.leave');
  const byName = useMemo(() => employees && [...employees].sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const { list, shown } = usePagedRows(state === 'failed' ? null : byName, EMPLOYEES_PAGE, matchesEmployeeSearch);
  const query = list.search.trim();
  return (
    <section
      aria-label={tGenerate('matched.title')}
      aria-busy={state === 'pending'}
      data-testid="generate-matched"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <h3 className="text-sm font-semibold">
        {byName && state !== 'failed' ? tGenerate('matched.titleCount', { count: byName.length }) : tGenerate('matched.title')}
      </h3>
      <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tGenerate('search')} className="w-full" />
      <ul
        aria-label={tGenerate('matched.title')}
        // It scrolls, so the keyboard must be able to reach it.
        tabIndex={0}
        className={cn('h-80 divide-y divide-border overflow-y-auto rounded-md border border-border transition-opacity', state === 'pending' && 'opacity-60')}
      >
        {shown.map((e) => (
          <li key={e.employmentId} className="flex min-h-12 flex-col justify-center px-3 py-1.5">
            <span className="block truncate text-sm">{e.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{codeAndPosition(e)}</span>
          </li>
        ))}
        {list.page && shown.length === 0 ? (
          <li className="px-3 py-3 text-sm text-muted-foreground">{query ? t('generateEmployeeNoMatch', { query }) : tGenerate('matched.nobody')}</li>
        ) : null}
      </ul>
      <PagedSearchPager list={state === 'failed' ? { ...list, error: '', refresh: () => void onRetry() } : list} />
    </section>
  );
}
