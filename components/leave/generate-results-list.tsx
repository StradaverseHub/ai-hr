'use client';

/**
 * GENERATE ENTITLEMENT, RESULTS BY EMPLOYEE (board 9e2b2778 revision 2; one line per employee since ae9af453).
 *
 * One line for each employee: their result and, where a leave type did not pass, the reason in words with a link to where it is
 * fixed. "Show details" opens that employee's calculation under the line. Mounted twice: step 3 (from the rehearsal) and View
 * Results of a past run (from its stored log, which holds no figures).
 *
 * IT DECIDES NOTHING. The status is the generation service's own, the reasons are `generationLineReason` over the engine's own
 * verdicts (lib/leave-generation-results.ts), and the six columns of what the run gives (790f6fbc) and the 14 of the calculation
 * (a4c7243d) print the engine's own values.
 *
 * IT HOLDS STILL. Every line has one height, and the table keeps the height of its first page while HR searches or turns the
 * pages, so nothing around it moves.
 */
import { Fragment, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { codeAndPosition } from '@/components/leave/generate-employee-panes';
import { usePagedRows } from '@/components/leave/generate-rows';
import { GenerateSummaryTable } from '@/components/leave/generate-summary-table';
import { PagedSearchBox, PagedSearchPager } from '@/components/paged-search';
import { Badge, tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { LeaveGenerationEmployee, LeaveYearGrantWarning } from '@/core/leave-generation';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { matchesEmployeeSearch } from '@/lib/employee-search';
import {
  GENERATION_FIX_LINKS,
  sortGenerationEmployees,
  tierLabelParts,
  type GenerationFigureLine,
  type GenerationReason,
  type GenerationResultRow,
} from '@/lib/leave-generation-results';
import { cn } from '@/lib/utils';

export type { GenerationResultRow };

const ROW_HEIGHT = 64;

/** Tamil and Thai words are long: they take a second row inside their cell instead of running over the next one. */
const wrapCls = 'whitespace-normal! [overflow-wrap:anywhere]';

const STATUS_LOOK: Record<LeaveGenerationEmployee['status'], 'success' | 'default' | 'danger' | 'warning'> = {
  granted: 'success',
  already_granted: 'default',
  not_granted: 'danger',
  not_included: 'warning',
};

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

export function GenerateResultsList({
  rows,
  year,
  title,
  size,
  newDays = false,
  onTitle,
}: {
  /** Keep its identity while the results are the same ones: another list opens on its first page. */
  rows: readonly GenerationResultRow[];
  year: number;
  title: string;
  /** Employees on a page. */
  size: number;
  /** The New days column. A stored log holds no days, so View Results leaves it out. */
  newDays?: boolean;
  /** Takes the heading, so the screen can bring the reader to it. */
  onTitle?: (el: HTMLHeadingElement | null) => void;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tResults = useTranslations('admin.leaveGenerate.results');
  const id = useId();
  const sorted = useMemo(() => sortGenerationEmployees(rows), [rows]);
  const { list, shown } = usePagedRows(sorted, size, matchesEmployeeSearch);
  /** The employees whose details are open. */
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (employmentId: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(employmentId)) next.add(employmentId);
      return next;
    });

  const reasonText = useReasonText();
  const statusLabel = (status: GenerationResultRow['status']) => {
    switch (status) {
      case 'granted':
        return t('generateResultStatus_granted_plain');
      case 'already_granted':
        return t('generateResultStatus_already_granted');
      case 'not_granted':
        return t('generateResultStatus_not_granted');
      case 'not_included':
        return t('generateResultStatus_not_included');
    }
  };
  const notIncludedText = (n: NonNullable<GenerationResultRow['notIncluded']>) => {
    switch (n.reason) {
      case 'joined_after_year':
        return t('generateNotIncluded_joined_after_year', { date: formatDmy(n.hiredOn), year });
      case 'left_before_year':
        return t('generateNotIncluded_left_before_year', { date: formatDmy(n.terminatedOn), year });
      case 'not_started_yet':
        return t('generateNotIncluded_not_started_yet', { date: formatDmy(n.hiredOn) });
      case 'joined_and_left_in_year':
        return t('generateNotIncluded_joined_and_left_in_year', { from: formatDmy(n.hiredOn), to: formatDmy(n.terminatedOn), year });
      case 'no_leave_type':
        return t('generateNotIncluded_no_leave_type', { year });
      case 'not_reached':
        return t('generateNotIncluded_not_reached');
      case 'information_correction_review':
        return t('generateNotIncluded_information_correction_review', { year });
    }
  };

  const columns = newDays ? 5 : 4;
  const query = list.search.trim();
  const empty = shown.length === 0;
  const spare = Math.max(0, Math.min(size, rows.length) - shown.length - (empty ? 1 : 0));

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-3" data-testid="generate-results">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={`${id}-title`} ref={onTitle} tabIndex={-1} className="text-sm font-semibold outline-none">{title}</h3>
        <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tGenerate('search')} className="w-full sm:w-72" />
      </div>
      <div className={cn(tableWrapCls, 'relative @container')}>
        {/* The padding of an employee's line holds in every theme, so two rows of words are never taller than ROW_HEIGHT. */}
        <table aria-labelledby={`${id}-title`} className="w-full min-w-[56rem] table-fixed text-sm [&_tr[data-employee]>td]:py-1!">
          <colgroup>
            {/* Narrower on a phone, so the status is in view beside the name. */}
            <col className="w-40 sm:w-64" />
            <col className="w-36" />
            {newDays ? <col className="w-24" /> : null}
            <col />
            <col className="w-36" />
          </colgroup>
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={thCls}>{t('generateIssuesEmployee')}</th>
              <th scope="col" className={thCls}>{tResults('status')}</th>
              {newDays ? <th scope="col" className={cn(thCls, 'text-right', wrapCls)}>{tResults('newDays')}</th> : null}
              <th scope="col" className={thCls}>{t('generateIssuesReason')}</th>
              <th scope="col" className={thCls}><span className="sr-only">{tResults('showDetails')}</span></th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {shown.map((r) => {
              const lines = r.lines ?? [];
              const warnings = lines.flatMap((l) => l.figures.warnings);
              const [first, ...others] = r.reasons;
              // One reason fits on the line, with its link. Everything else is in the details.
              const said = r.notIncluded
                ? notIncludedText(r.notIncluded)
                : first
                  ? `${first.leaveTypeName}: ${reasonText(first.reason)}`
                  : warnings.length
                    ? t(WARNING_KEY[warnings[0]] as Parameters<typeof t>[0])
                    : null;
              const summary = r.summary ?? [];
              const hasDetails = summary.length > 0 || lines.length > 0 || r.reasons.length > 0;
              const isOpen = hasDetails && open.has(r.employmentId);
              const panel = `${id}-${r.employmentId}`;
              const who = [r.name, r.employeeCode].filter(Boolean).join(' · ');
              return (
                <Fragment key={r.employmentId}>
                  <tr data-employee={r.employmentId} data-status={r.status} style={{ height: ROW_HEIGHT }}>
                    <td className="px-3 py-1">
                      <span className="block truncate" title={r.name}>{r.name}</span>
                      <span className="block truncate text-xs text-muted-foreground" title={codeAndPosition(r)}>{codeAndPosition(r)}</span>
                    </td>
                    <td className="px-3 py-1"><Badge variant={STATUS_LOOK[r.status]} className={wrapCls}>{statusLabel(r.status)}</Badge></td>
                    {newDays ? <td className={cn('px-3 py-1', tableAmountCls)}>{formatDays(r.days)}</td> : null}
                    <td className="px-3 py-1">
                      <div className="flex min-w-0 items-center gap-2">
                        {warnings.length ? <Badge variant="warning" className={cn('max-w-[36%] shrink-0', wrapCls)}>{tResults('warnings', { count: warnings.length })}</Badge> : null}
                        {said ? <span className="line-clamp-2 min-w-0" title={said}>{said}</span> : null}
                        {!r.notIncluded && first?.reason.fix ? <FixLink to={first.reason.fix} className={cn('max-w-[36%]', wrapCls)} /> : null}
                        {others.length ? <span className="shrink-0 text-xs text-muted-foreground">{t('generateReviewMore', { count: others.length })}</span> : null}
                      </div>
                    </td>
                    <td className="px-3 py-1 text-right">
                      {hasDetails ? (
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
                  {isOpen ? (
                    <tr id={panel} data-details={r.employmentId}>
                      <td colSpan={columns} className="p-0">
                        {/* As wide as the part of the table on screen, and staying there when the table is scrolled sideways. */}
                        <div className="sticky left-0 w-[100cqw] space-y-3 bg-muted/40 p-4">
                          <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                            <span className="font-semibold">{lines.length ? tResults('calculationFor', { name: who }) : who}</span>
                            {lines.length ? <span className="text-xs text-muted-foreground">{tResults('scrollHint')}</span> : null}
                          </p>
                          {summary.length ? <GenerateSummaryTable lines={summary} year={year} employeeName={r.name} /> : null}
                          {lines.length ? <FigureTable lines={lines} employeeName={r.name} /> : null}
                          <OtherReasons row={r} />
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
                  {query ? t('generateEmployeeNoMatch', { query }) : t('generateResultsNone')}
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
      <PagedSearchPager list={list} />
    </section>
  );
}

/** The leave types the engine worked no figures out for (not eligible, already granted), one line each. */
function OtherReasons({ row }: { row: GenerationResultRow }) {
  const reasonText = useReasonText();
  const withFigures = new Set((row.lines ?? []).map((l) => l.leaveTypeId));
  const rest = row.reasons.filter((x) => !withFigures.has(x.leaveTypeId));
  if (rest.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm">
      {rest.map((x) => (
        <li key={x.leaveTypeId}>
          <span className="font-medium">{x.leaveTypeName}</span>
          {': '}
          {reasonText(x.reason)} {x.reason.fix ? <FixLink to={x.reason.fix} /> : null}
        </li>
      ))}
    </ul>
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
