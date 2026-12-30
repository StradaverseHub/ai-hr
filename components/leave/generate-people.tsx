'use client';

/**
 * GENERATE ENTITLEMENT, EMPLOYEE BY EMPLOYEE (boards 9e2b2778, ae9af453 and fed8129b): the counts by status, and one line for each
 * employee with their status, their new days and why. Step 3 shows the check with it, View Results a past run.
 *
 * IT DECIDES NOTHING. The status, the counts and the reasons are the server's (lib/leave-generation-status.ts and
 * lib/leave-generation-people.ts); the six columns of what the run gives (790f6fbc) and the 14 of the calculation (a4c7243d) print
 * the engine's own values.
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
import { GenerateSummaryTable } from '@/components/leave/generate-summary-table';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer, type SearchPage } from '@/components/paged-search';
import { Badge, tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { LeaveYearGrantWarning } from '@/core/leave-generation';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { matchesEmployeeSearch } from '@/lib/employee-search';
import { GENERATION_PEOPLE_PAGE, whySentence, whyValues, type GenerationPersonRow, type GenerationWhy } from '@/lib/leave-generation-people';
import { GENERATION_FIX_LINKS, tierLabelParts, type GenerationFigureLine, type GenerationReason } from '@/lib/leave-generation-results';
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
export const codeAndPosition = (e: { employeeCode: string | null; position: string | null }) => [e.employeeCode, e.position].filter(Boolean).join(' · ');

/** The words for a status: before a run, what will happen; `done`, what did. Only "Ready to Generate" reads differently. */
export function useStatusWords(done: boolean) {
  const tPeople = useTranslations('admin.leaveGenerate.people');
  return (status: GenerationPersonStatus) => (status === 'ready' && done ? tPeople('given') : tPeople(status));
}

const WARNING_KEY: Record<LeaveYearGrantWarning, string> = {
  below_statutory_floor: 'generateFigureWarn_below_statutory_floor',
  carry_forfeited: 'generateFigureWarn_carry_forfeited',
  max_balance_capped_carry: 'generateFigureWarn_max_balance_capped_carry',
  max_balance_capped_grant: 'generateFigureWarn_max_balance_capped_grant',
  prorated_first_year: 'generateFigureWarn_prorated_first_year',
  // 7ee0135e — part of the year is on the earlier Job Grade's table (leave follows a benefit effective date).
  leave_benefit_date: 'generateFigureWarn_leave_benefit_date',
};

/** The key is the engine verdict's own label; test/9e2b2778-generate-reasons.test.ts checks every value it can take, in every
 *  language. */
function useReasonText() {
  const t = useTranslations('admin.leave');
  return (reason: GenerationReason) => t(reason.key as Parameters<typeof t>[0], reason.date === undefined ? undefined : { date: formatDmy(reason.date) });
}

/** A reason as a sentence, in the reader's language, and the page where it is put right. */
function useWhyText(year: number, done: boolean) {
  const tWhy = useTranslations('admin.leaveGenerate.why');
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const tField = useTranslations('people.informationCorrection.fields');
  return (why: GenerationWhy, named: boolean) => {
    const { key, namesType, fix } = whySentence(why, done);
    const fields = (why.fields ?? []).map((f) => (tField.has(f as never) ? tField(f as never) : f));
    const said = tWhy(key, whyValues(why, { year, fields }));
    return { said: named && !namesType && why.leaveTypeName ? tPeople('ofType', { type: why.leaveTypeName, reason: said }) : said, fix };
  };
}

/** The five figures: who gets new entitlement first and largest, then the others, then everybody. */
export function PeopleFigures({ people, done = false }: { people: GenerationPeople; done?: boolean }) {
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const format = useFormatter();
  const label = useStatusWords(done);
  const figures = [
    ...GENERATION_PERSON_STATUSES.map((status) => ({ key: status as string, label: label(status), note: done ? null : tPeople(`${status}Note`), value: peopleInStatus(people, status) })),
    { key: 'total', label: tPeople('total'), note: done ? null : tPeople('totalNote'), value: people.total },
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
              {f.note ? <span className="block text-xs text-muted-foreground">{f.note}</span> : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Everybody of one check or one run: a button for each status with its count, the search, the lines, and the pages. */
export function GeneratePeople({
  people,
  year,
  title,
  done = false,
  filter,
  onFilter,
  first,
  load,
  active = true,
  onTitle,
}: {
  /** The counts of the whole selection. */
  people: GenerationPeople;
  year: number;
  title: string;
  /** A run that was made, not one that is being checked. */
  done?: boolean;
  /** The one status shown; null for everybody. */
  filter: GenerationPersonStatus | null;
  onFilter: (filter: GenerationPersonStatus | null) => void;
  /** The first page of everybody, where it came with the counts. */
  first?: PeoplePage;
  /** Keep its identity: another one starts again from the first page. */
  load: LoadPeople;
  /** False while it is not on screen: nothing is asked until it is. */
  active?: boolean;
  /** Takes the heading, so the screen can bring the reader to it. */
  onTitle?: (el: HTMLHeadingElement | null) => void;
}) {
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const format = useFormatter();
  const label = useStatusWords(done);
  const id = useId();
  const ask = useCallback(
    (at: { search: string; after: string | null }): Promise<SearchAnswer<PeoplePage>> =>
      first && filter === null && !at.after && !at.search.trim() ? Promise.resolve({ ok: true, value: first }) : load({ ...at, status: filter }),
    [filter, first, load],
  );
  const list = usePagedSearch<GenerationPersonRow, string>(ask, active);
  const rows = list.page?.rows ?? (filter === null ? first?.rows : undefined);
  const chips = [
    { key: null, label: tPeople('all'), count: people.total },
    ...GENERATION_PERSON_STATUSES.map((status) => ({ key: status, label: status === 'ready' && !done ? tPeople('readyShort') : label(status), count: peopleInStatus(people, status) })),
  ];
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-3" data-testid="generate-people">
      <h3 id={`${id}-title`} ref={onTitle} tabIndex={-1} className="sr-only">{title}</h3>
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
      <PeopleTable rows={rows ?? null} keep={people.total} year={year} done={done} busy={list.busy} query={list.search.trim()} titleId={`${id}-title`} />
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
      <PeopleTable rows={shown} keep={rows.length} year={year} done query={list.search.trim()} titleId={`${id}-title`} ownReasonsOnly />
      <PagedSearchPager list={list} />
    </section>
  );
}

function PeopleTable({
  rows,
  keep,
  year,
  done,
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
  done: boolean;
  busy?: boolean;
  query: string;
  titleId: string;
  /** The run kept only the leave types that gave nothing, and no days: each is named, and there is no New days column. */
  ownReasonsOnly?: boolean;
}) {
  const t = useTranslations('admin.leave');
  const tResults = useTranslations('admin.leaveGenerate.results');
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const label = useStatusWords(done);
  const whyText = useWhyText(year, done);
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
            const lines = r.lines ?? [];
            const warnings = lines.flatMap((l) => l.figures.warnings);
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
                      {warnings.length ? <Badge variant="warning" className={cn('max-w-[36%] shrink-0 normal-case', wrapCls)}>{tResults('warnings', { count: warnings.length })}</Badge> : null}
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
                        <Details row={r} year={year} whyText={whyText} />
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

/** One employee, leave type by leave type: what each gives and why, and how the figures come about where the run worked them out. */
function Details({ row, year, whyText }: { row: GenerationPersonRow; year: number; whyText: ReturnType<typeof useWhyText> }) {
  const t = useTranslations('admin.leave');
  const tResults = useTranslations('admin.leaveGenerate.results');
  const lines = row.lines ?? [];
  const summary = row.summary ?? [];
  const who = [row.name, row.employeeCode].filter(Boolean).join(' · ');
  const rule = row.decidedBy;
  return (
    <>
      <p className="text-sm font-semibold">{lines.length ? tResults('calculationFor', { name: who }) : who}</p>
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
      {summary.length ? <GenerateSummaryTable lines={summary} year={year} employeeName={row.name} /> : null}
      {lines.length ? <p className="text-xs text-muted-foreground">{tResults('scrollHint')}</p> : null}
      {lines.length ? <FigureTable lines={lines} employeeName={row.name} /> : null}
      {rule ? (
        // 6e9a126e — which entitlement rule decided. r193: no rule is not a missing rule, it is a leave type whose one table needs none.
        <p className="text-xs text-muted-foreground" data-testid="generate-decided-by">
          {rule.ruleName == null
            ? t('generateDecidedBySoleLine', { template: rule.templateName })
            : t('generateDecidedByLine', { rule: rule.ruleName, template: rule.templateName, also: rule.alsoMatched })}{' '}
          {t('generateDecidedByNote')}
        </p>
      ) : null}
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

/** a4c7243d stage 3 — one employee's leave types with the engine's figures, one row each. The leave type stays in view. */
function FigureTable({ lines, employeeName }: { lines: readonly GenerationFigureLine[]; employeeName: string }) {
  const t = useTranslations('admin.leave');
  const reasonText = useReasonText();
  const words = 'px-3 py-2 whitespace-nowrap';
  const cell = cn(words, 'text-right tabular-nums');
  const head = cn(words, 'font-medium');
  const amountHead = cn(head, 'text-right');
  const frozen = 'sticky left-0 z-10 border-r border-border';
  return (
    // It scrolls sideways, so the keyboard must be able to reach it.
    <div tabIndex={0} className="overflow-x-auto rounded-md border border-border bg-card">
      <table aria-label={t('generateFiguresAria', { name: employeeName })} className="w-full text-left text-xs">
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className={cn(head, frozen, 'bg-muted')}>{t('generateIssuesType')}</th>
            <th scope="col" className={head}>{t('generateFigureCol_table')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_service')}</th>
            <th scope="col" className={head}>{t('generateFigureCol_tier')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_annual')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_serviceDays')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_earned')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_carryDays')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_actualCarry')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_maxBalance')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_existing')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_calculated')}</th>
            <th scope="col" className={amountHead}>{t('generateFigureCol_final')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t('generateFigureCol_warning')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {lines.map(({ leaveTypeId, leaveTypeName, reason, figures: f }) => {
            const tier = f.tier ? tierLabelParts(f.tier) : null;
            return (
              <tr key={leaveTypeId} data-leave-type={leaveTypeId}>
                {/* On a phone it wraps, to leave room for the figures. */}
                <th scope="row" className={cn(head, frozen, 'bg-card max-sm:whitespace-normal!')}>{leaveTypeName}</th>
                <td className={words}>{f.entitlementTable ?? '—'}</td>
                <td className={cell}>{t('generateFigureYears', { count: f.serviceYears })}</td>
                <td className={words}>
                  {tier == null
                    ? '—'
                    : tier.key === 'generateFigureTierOpen'
                      ? t('generateFigureTierOpen', tier.values)
                      : t('generateFigureTierRange', tier.values)}
                </td>
                <td className={cell}>{formatDays(f.annualEntitlement)}</td>
                <td className={cell}>{f.eligibleServiceDays}</td>
                <td className={cell}>{formatDays(f.earnedToDate)}</td>
                <td className={cell}>
                  {f.carryForwardDays == null
                    ? '—'
                    : f.carryForwardPercent != null
                      ? f.carryForwardDays > 0
                        ? t('generateFigureCarryPercent', { percent: f.carryForwardPercent, days: formatDays(f.carryForwardDays) })
                        : t('generateFigureCarryPercentOnly', { percent: f.carryForwardPercent })
                      : formatDays(f.carryForwardDays)}
                </td>
                <td className={cell}>{formatDays(f.actualCarryForward)}</td>
                <td className={cell}>{f.maximumBalance == null ? t('generateFigureNoLimit') : formatDays(f.maximumBalance)}</td>
                <td className={cell}>{formatDays(f.existingBalance)}</td>
                <td className={cell}>{formatDays(f.calculatedEntitlement)}</td>
                <td className={cn(cell, 'font-semibold')}>{formatDays(f.finalBalance)}</td>
                <td className="min-w-64 px-3 py-2">
                  {reason && (
                    <span className="block">
                      {reasonText(reason)} {reason.fix ? <FixLink to={reason.fix} /> : null}
                    </span>
                  )}
                  {f.warnings.map((w) => (
                    <span key={w} data-warning={w} className="block text-amber-700 dark:text-amber-400">
                      {t(WARNING_KEY[w] as Parameters<typeof t>[0])}
                    </span>
                  ))}
                  {!reason && f.warnings.length === 0 && '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
