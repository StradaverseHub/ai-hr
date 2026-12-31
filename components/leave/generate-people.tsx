'use client';

/**
 * A GENERATION RUN, EMPLOYEE BY EMPLOYEE (boards 9e2b2778, ae9af453 and fed8129b), in View Results: the counts by status, and one line
 * for each employee with their status, their new days and why.
 *
 * IT DECIDES NOTHING. The status, the counts and the reasons are the server's (lib/leave-generation-status.ts and
 * lib/leave-generation-people.ts).
 *
 * ONE PAGE IS HELD. The server searches, narrows and pages; see core/leave-generation-list.ts.
 *
 * IT HOLDS STILL. The counts are of the whole selection whatever is shown, every line has one height, and the table keeps the
 * height of its first page while HR searches, narrows or turns the pages, so nothing around it moves.
 */
import { Fragment, useCallback, useId, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { usePagedRows } from '@/components/leave/generate-rows';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer, type SearchPage } from '@/components/paged-search';
import { Badge, tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { formatDays } from '@/lib/day-format';
import { matchesEmployeeSearch } from '@/lib/employee-search';
import { GENERATION_PEOPLE_PAGE, whySentence, whyValues, type GenerationPersonRow, type GenerationWhy } from '@/lib/leave-generation-people';
import { GENERATION_FIX_LINKS } from '@/lib/leave-generation-results';
import { GENERATION_PERSON_STATUSES, peopleInStatus, type GenerationPeople, type GenerationPersonStatus } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';

/** One page of employees, and the one question that brings another. */
export type PeoplePage = SearchPage<GenerationPersonRow, string>;
export type LoadPeople = (at: { status: GenerationPersonStatus | null; search: string; after: string | null }) => Promise<SearchAnswer<PeoplePage>>;

const ROW_HEIGHT = 64;

/** Tamil and Thai words are long: they take a second row inside their cell instead of running over the next one. */
const wrapCls = 'whitespace-normal! [overflow-wrap:anywhere]';

const STATUS_LOOK: Record<GenerationPersonStatus, 'success' | 'info' | 'default' | 'warning'> = {
  ready: 'success',
  granted: 'info',
  not_eligible: 'default',
  needs_review: 'warning',
};

/** "CHCE0071 · Payroll Executive". */
const codeAndPosition = (e: { employeeCode: string | null; position: string | null }) => [e.employeeCode, e.position].filter(Boolean).join(' · ');

/** The words for a status, as the run ended with it: "Ready to Generate" got their leave. */
function useStatusWords() {
  const tPeople = useTranslations('admin.leaveGenerate.people');
  return (status: GenerationPersonStatus) => tPeople(status === 'ready' ? 'given' : status);
}

/** A reason as a sentence, in the reader's language, and the page where it is put right. */
function useWhyText(year: number) {
  const tWhy = useTranslations('admin.leaveGenerate.why');
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const tField = useTranslations('people.informationCorrection.fields');
  return (why: GenerationWhy, named: boolean) => {
    const { key, namesType, fix } = whySentence(why);
    const fields = (why.fields ?? []).map((f) => (tField.has(f as never) ? tField(f as never) : f));
    const said = tWhy(key, whyValues(why, { year, fields }));
    return { said: named && !namesType && why.leaveTypeName ? tPeople('ofType', { type: why.leaveTypeName, reason: said }) : said, fix };
  };
}

/** The five figures: who gets new entitlement first and largest, then the others, then everybody. */
export function PeopleFigures({ people }: { people: GenerationPeople }) {
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const format = useFormatter();
  const label = useStatusWords();
  const figures = [
    ...GENERATION_PERSON_STATUSES.map((status) => ({ key: status as string, label: label(status), value: peopleInStatus(people, status) })),
    { key: 'total', label: tPeople('total'), value: people.total },
  ];
  return (
    <dl data-testid="generate-figures" className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))]">
      {figures.map((f) => {
        const first = f.key === 'ready';
        return (
          <div
            key={f.key}
            className={cn(
              'flex min-w-0 flex-col rounded-lg border px-4 py-3 [overflow-wrap:anywhere]',
              first ? 'col-span-2 border-emerald-600 bg-emerald-50 lg:col-span-1 dark:border-emerald-500 dark:bg-emerald-500/10' : 'border-border bg-card',
            )}
          >
            <dt className={cn('text-sm font-medium', first && 'text-emerald-800 dark:text-emerald-300')}>{f.label}</dt>
            <dd className="mt-auto">
              <span data-figure={f.key} className={cn('block font-semibold tabular-nums', first ? 'text-4xl text-emerald-800 dark:text-emerald-300' : 'text-2xl')}>
                {format.number(f.value)}
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Everybody of one run: a button for each status with its count, the search, the lines, and the pages. */
export function GeneratePeople({
  people,
  year,
  title,
  filter,
  onFilter,
  load,
}: {
  /** The counts of the whole selection. */
  people: GenerationPeople;
  year: number;
  title: string;
  /** The one status shown; null for everybody. */
  filter: GenerationPersonStatus | null;
  onFilter: (filter: GenerationPersonStatus | null) => void;
  /** Keep its identity: another one starts again from the first page. */
  load: LoadPeople;
}) {
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const format = useFormatter();
  const label = useStatusWords();
  const id = useId();
  const ask = useCallback((at: { search: string; after: string | null }): Promise<SearchAnswer<PeoplePage>> => load({ ...at, status: filter }), [filter, load]);
  const list = usePagedSearch<GenerationPersonRow, string>(ask);
  const chips = [
    { key: null, label: tPeople('all'), count: people.total },
    ...GENERATION_PERSON_STATUSES.map((status) => ({ key: status, label: label(status), count: peopleInStatus(people, status) })),
  ];
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-3" data-testid="generate-people">
      <h3 id={`${id}-title`} className="sr-only">{title}</h3>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label={tPeople('show')} className="flex min-w-0 flex-wrap gap-2">
          {chips.map((chip) => {
            const pressed = filter === chip.key;
            return (
              <button
                key={chip.key ?? 'all'}
                type="button"
                data-filter={chip.key ?? 'all'}
                aria-pressed={pressed}
                onClick={() => onFilter(chip.key)}
                className={cn(
                  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1 text-left text-sm font-medium transition-colors',
                  pressed ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:bg-muted',
                )}
              >
                {chip.label} <span className="tabular-nums">{format.number(chip.count)}</span>
              </button>
            );
          })}
        </div>
        <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tPeople('search')} className="w-full sm:w-64" />
      </div>
      <PeopleTable rows={list.page?.rows ?? null} keep={people.total} year={year} busy={list.busy} query={list.search.trim()} titleId={`${id}-title`} />
      <PagedSearchPager list={list} />
    </section>
  );
}

/** Who an earlier run did not grant: it kept no counts by status and no list of everybody, so the lines it has are all there is. */
export function OlderRunPeople({ rows, year, title }: { rows: readonly GenerationPersonRow[]; year: number; title: string }) {
  const tGenerate = useTranslations('admin.leaveGenerate');
  const id = useId();
  const { list, shown } = usePagedRows(rows, GENERATION_PEOPLE_PAGE, matchesEmployeeSearch);
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-3" data-testid="generate-people">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={`${id}-title`} className="text-sm font-semibold">{title}</h3>
        <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tGenerate('search')} className="w-full sm:w-72" />
      </div>
      <PeopleTable rows={shown} keep={rows.length} year={year} query={list.search.trim()} titleId={`${id}-title`} ownReasonsOnly />
      <PagedSearchPager list={list} />
    </section>
  );
}

function PeopleTable({
  rows,
  keep,
  year,
  busy = false,
  query,
  titleId,
  ownReasonsOnly = false,
}: {
  /** Null until the first page is here. */
  rows: readonly GenerationPersonRow[] | null;
  /** Everybody there is: the table is as tall as a page of them, whatever is shown. */
  keep: number;
  year: number;
  busy?: boolean;
  query: string;
  titleId: string;
  /** The run kept only the leave types that gave nothing, and no days: each is named, and there is no New days column. */
  ownReasonsOnly?: boolean;
}) {
  const t = useTranslations('admin.leave');
  const tResults = useTranslations('admin.leaveGenerate.results');
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const label = useStatusWords();
  const whyText = useWhyText(year);
  const id = useId();
  /** The employees whose details are open. */
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (employmentId: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(employmentId)) next.add(employmentId);
      return next;
    });
  const columns = ownReasonsOnly ? 4 : 5;
  const shown = rows ?? [];
  const empty = rows !== null && shown.length === 0;
  const spare = Math.max(0, Math.min(GENERATION_PEOPLE_PAGE, Math.max(keep, 1)) - shown.length - (empty ? 1 : 0));
  return (
    <div className={cn(tableWrapCls, 'relative @container')}>
      {/* The padding of an employee's line holds in every theme, so two rows of words are never taller than ROW_HEIGHT. */}
      <table aria-labelledby={titleId} aria-busy={busy} className="w-full min-w-[56rem] table-fixed text-sm [&_tr[data-employee]>td]:py-1!">
        <colgroup>
          {/* Narrower on a phone, so the status is in view beside the name. */}
          <col className="w-40 sm:w-64" />
          <col className="w-40" />
          {ownReasonsOnly ? null : <col className="w-24" />}
          <col />
          <col className="w-36" />
        </colgroup>
        <thead className={theadCls}>
          <tr>
            <th scope="col" className={thCls}>{t('generateIssuesEmployee')}</th>
            <th scope="col" className={thCls}>{tResults('status')}</th>
            {ownReasonsOnly ? null : <th scope="col" className={cn(thCls, 'text-right', wrapCls)}>{tResults('newDays')}</th>}
            <th scope="col" className={thCls}>{t('generateIssuesReason')}</th>
            <th scope="col" className={thCls}><span className="sr-only">{tResults('showDetails')}</span></th>
          </tr>
        </thead>
        <tbody className={cn(tbodyCls, 'transition-opacity', busy && 'opacity-60')}>
          {shown.map((r) => {
            const [first, ...others] = r.why;
            // One reason fits on the line, with its link. Everything else is in the details.
            const main = first ? whyText(first, ownReasonsOnly || others.length > 0) : null;
            const isOpen = open.has(r.employmentId);
            const panel = `${id}-${r.employmentId}`;
            return (
              <Fragment key={r.employmentId}>
                <tr data-employee={r.employmentId} data-status={r.status} style={{ height: ROW_HEIGHT }}>
                  <td className="px-3 py-1">
                    <span className="block truncate" title={r.name}>{r.name}</span>
                    <span className="block truncate text-xs text-muted-foreground" title={codeAndPosition(r)}>{codeAndPosition(r)}</span>
                  </td>
                  <td className="px-3 py-1"><Badge variant={STATUS_LOOK[r.status]} className={cn('normal-case', wrapCls)}>{label(r.status)}</Badge></td>
                  {ownReasonsOnly ? null : <td className={cn('px-3 py-1', tableAmountCls)}>{r.days === null ? '–' : formatDays(r.days)}</td>}
                  <td className="px-3 py-1">
                    <div className="flex min-w-0 items-center gap-2">
                      {main ? <span className="line-clamp-2 min-w-0" title={main.said}>{main.said}</span> : null}
                      {main?.fix ? <FixLink to={main.fix} className={cn('max-w-[36%]', wrapCls)} /> : null}
                      {others.length ? <span className="shrink-0 text-xs text-muted-foreground">{t('generateReviewMore', { count: others.length })}</span> : null}
                    </div>
                  </td>
                  <td className="px-3 py-1 text-right">
                    {first ? (
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={isOpen ? panel : undefined}
                        aria-label={isOpen ? tResults('hideDetailsOf', { name: r.name }) : tResults('showDetailsOf', { name: r.name })}
                        onClick={() => toggle(r.employmentId)}
                        className="font-medium text-primary underline underline-offset-4 hover:no-underline"
                      >
                        {isOpen ? tResults('hideDetails') : tResults('showDetails')}
                      </button>
                    ) : null}
                  </td>
                </tr>
                {isOpen && first ? (
                  <tr id={panel} data-details={r.employmentId}>
                    <td colSpan={columns} className="p-0">
                      {/* As wide as the part of the table on screen, and staying there when the table is scrolled sideways. */}
                      <div className="sticky left-0 w-[100cqw] space-y-3 bg-muted/40 p-4">
                        <Details row={r} whyText={whyText} />
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
          {empty ? (
            <tr style={{ height: ROW_HEIGHT }}>
              <td colSpan={columns} className="px-3 py-1 text-muted-foreground">
                {query ? t('generateEmployeeNoMatch', { query }) : tPeople('none')}
              </td>
            </tr>
          ) : null}
          {spare > 0 ? (
            <tr aria-hidden>
              <td colSpan={columns} style={{ height: spare * ROW_HEIGHT }} />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/** One employee, leave type by leave type: what each gave and why. */
function Details({ row, whyText }: { row: GenerationPersonRow; whyText: ReturnType<typeof useWhyText> }) {
  return (
    <>
      <p className="text-sm font-semibold">{[row.name, row.employeeCode].filter(Boolean).join(' · ')}</p>
      <ul className="space-y-1 text-sm">
        {row.why.map((why) => {
          const { said, fix } = whyText(why, false);
          return (
            <li key={why.leaveTypeId ?? why.code}>
              {why.leaveTypeName ? <><span className="font-medium">{why.leaveTypeName}</span>{': '}</> : null}
              {said} {fix ? <FixLink to={fix} /> : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function FixLink({ to, className }: { to: keyof typeof GENERATION_FIX_LINKS; className?: string }) {
  const t = useTranslations('admin.leave');
  return (
    <Link href={GENERATION_FIX_LINKS[to]} className={cn('shrink-0 font-medium text-primary underline underline-offset-4 hover:no-underline', className)}>
      {t('generateResultFix')}
    </Link>
  );
}
