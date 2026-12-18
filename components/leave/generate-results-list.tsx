'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';
import { formatDmy } from '@/lib/date-display';
import {
  GENERATION_FIX_LINKS,
  GENERATION_RESULT_FILTERS,
  generationStatusInFilter,
  sortGenerationEmployees,
  tierLabelParts,
  type GenerationFigureLine,
  type GenerationReason,
  type GenerationResultFilter,
  type GenerationResultRow,
} from '@/lib/leave-generation-results';
import type { LeaveGenerationEmployee, LeaveYearGrantWarning } from '@/core/leave-generation';

/**
 * 9e2b2778 (revision 2) — GENERATE ENTITLEMENT, RESULTS BY EMPLOYEE.
 *
 * One row per chosen employee: their result (will be granted, already granted, not granted, not included) and,
 * for every leave type that did not pass, the reason in words with a link to where it is fixed. Mounted twice:
 * step ③ Validation & Preview (from the dry run) and the run history's "View results" (from the stored log).
 *
 * IT DECIDES NOTHING. Every row arrives built: the status from the generation service's own per-employee
 * result, the reasons from `generationLineReason` over the engine's own verdicts (lib/leave-generation-results.ts).
 * This file only filters, orders and prints.
 *
 * ⚠️ MERGE NOTE (board a4c7243d stage 3 adds per-line columns on another branch): the per-leave-type reason line
 * is `ReasonLine` below and the row shape is `GenerationResultRow.reasons` (lib/leave-generation-results.ts).
 * Extra per-line figures belong on that line; nothing else in this file needs to change for them.
 *
 * a4c7243d stage 3 — THE FIGURES. Where the engine worked figures out for an employee (the preview; the run
 * history stores none), their leave types are printed as one row each in `FigureTable` — the engine's own
 * values, formatted, never recomputed — with the reason (if it did not pass) and any warning in the last
 * column. A wide table, so it scrolls sideways like the sibling tables on this screen. Reasons for leave types
 * with no figures (not eligible, already granted, …) stay as `ReasonLine`s beneath it, so each type is said once.
 */
export type { GenerationResultRow };
/** Rows printed at most; the filter narrows the rest. Keeps a "select everyone" preview of thousands responsive. */
const ROW_LIMIT = 300;

const STATUS_CLS: Record<LeaveGenerationEmployee['status'], string> = {
  granted: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  already_granted: 'bg-muted text-muted-foreground',
  not_granted: 'bg-destructive/10 text-destructive',
  not_included: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
};

export function GenerateResultsList({
  rows,
  year,
  showFilter = true,
  ariaLabel,
}: {
  rows: GenerationResultRow[];
  year: number;
  showFilter?: boolean;
  ariaLabel: string;
}) {
  const t = useTranslations('admin.leave');
  const [filter, setFilter] = useState<GenerationResultFilter>('all');
  const counts = useMemo(() => {
    const out = {} as Record<GenerationResultFilter, number>;
    for (const f of GENERATION_RESULT_FILTERS) out[f] = rows.filter((r) => generationStatusInFilter(r.status, f)).length;
    return out;
  }, [rows]);
  const shownRows = useMemo(
    () => sortGenerationEmployees(rows.filter((r) => generationStatusInFilter(r.status, filter))),
    [rows, filter],
  );

  const filterLabel = (f: GenerationResultFilter) => {
    const count = counts[f];
    switch (f) {
      case 'all':
        return t('generateResultsFilter_all', { count });
      case 'granted':
        return t('generateResultsFilter_granted', { count });
      case 'not_granted':
        return t('generateResultsFilter_not_granted', { count });
      case 'not_included':
        return t('generateResultsFilter_not_included', { count });
    }
  };
  const statusLabel = (r: GenerationResultRow) => {
    switch (r.status) {
      case 'granted':
        return r.days == null ? t('generateResultStatus_granted_plain') : t('generateResultStatus_granted', { days: r.days });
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

  return (
    <div className="space-y-2">
      {showFilter && (
        <div role="group" aria-label={t('generateResultsFilterAria')} className="flex flex-wrap gap-1.5">
          {GENERATION_RESULT_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
                filter === f
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:bg-muted',
              )}
            >
              {filterLabel(f)}
            </button>
          ))}
        </div>
      )}
      {shownRows.length === 0 ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{t('generateResultsNone')}</p>
      ) : (
        <ul aria-label={ariaLabel} className="divide-y divide-border rounded-lg border border-border">
          {shownRows.slice(0, ROW_LIMIT).map((r) => (
            <li key={r.employmentId} data-status={r.status} className="space-y-1 px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 text-xs font-medium text-foreground">
                  {r.name}
                  {r.employeeCode && <span className="font-normal text-muted-foreground"> · {r.employeeCode}</span>}
                </span>
                <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', STATUS_CLS[r.status])}>
                  {statusLabel(r)}
                </span>
              </div>
              {r.notIncluded && <p className="text-[11px] text-muted-foreground">{notIncludedText(r.notIncluded)}</p>}
              {r.lines && r.lines.length > 0 && <FigureTable lines={r.lines} employeeName={r.name} />}
              {(() => {
                const withFigures = new Set((r.lines ?? []).map((x) => x.leaveTypeId));
                const rest = r.reasons.filter((x) => !withFigures.has(x.leaveTypeId));
                return (
                  rest.length > 0 && (
                    <ul className="space-y-0.5">
                      {rest.map((x) => (
                        <ReasonLine key={x.leaveTypeId} leaveTypeName={x.leaveTypeName} reason={x.reason} />
                      ))}
                    </ul>
                  )
                );
              })()}
            </li>
          ))}
        </ul>
      )}
      {shownRows.length > ROW_LIMIT && (
        <p className="text-[11px] text-muted-foreground">
          {t('generateResultsMore', { shown: ROW_LIMIT, total: shownRows.length })}
        </p>
      )}
    </div>
  );
}

/** One leave type's reason, and where to fix it. */
function ReasonLine({ leaveTypeName, reason }: { leaveTypeName: string; reason: GenerationReason }) {
  const t = useTranslations('admin.leave');
  return (
    <li className="text-[11px] text-muted-foreground">
      <span className="font-medium text-foreground">{leaveTypeName}</span>
      {': '}
      {/* The key is the engine verdict's own label (generationLineReason); every value it can take is in the
          catalogue (test/9e2b2778-generate-reasons.test.ts checks all of them in every locale). */}
      {t(reason.key as Parameters<typeof t>[0])}
      {reason.fix && (
        <>
          {' '}
          <Link href={GENERATION_FIX_LINKS[reason.fix]} className="font-medium text-primary underline underline-offset-2">
            {t('generateResultFix')}
          </Link>
        </>
      )}
    </li>
  );
}

/** Days as the engine holds them (2 decimals); a dash where the engine did not reach that step. */
const fmtDays = (n: number | null | undefined) => (n == null ? '—' : n.toFixed(2));

const WARNING_KEY: Record<LeaveYearGrantWarning, string> = {
  below_statutory_floor: 'generateFigureWarn_below_statutory_floor',
  carry_forfeited: 'generateFigureWarn_carry_forfeited',
  max_balance_capped_carry: 'generateFigureWarn_max_balance_capped_carry',
  max_balance_capped_grant: 'generateFigureWarn_max_balance_capped_grant',
  prorated_first_year: 'generateFigureWarn_prorated_first_year',
};

/** a4c7243d stage 3 — one employee's leave types with the engine's figures, one row each. */
function FigureTable({ lines, employeeName }: { lines: GenerationFigureLine[]; employeeName: string }) {
  const t = useTranslations('admin.leave');
  const cell = 'px-2 py-1 text-right tabular-nums whitespace-nowrap';
  const head = 'px-2 py-1 text-right font-medium whitespace-nowrap';
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label={t('generateFiguresAria', { name: employeeName })} className="w-full text-left text-[11px]">
        <thead className="bg-muted/60 text-muted-foreground">
          <tr>
            <th className="px-2 py-1 font-medium whitespace-nowrap">{t('generateIssuesType')}</th>
            <th className="px-2 py-1 font-medium whitespace-nowrap">{t('generateFigureCol_table')}</th>
            <th className={head}>{t('generateFigureCol_service')}</th>
            <th className="px-2 py-1 font-medium whitespace-nowrap">{t('generateFigureCol_tier')}</th>
            <th className={head}>{t('generateFigureCol_annual')}</th>
            <th className={head}>{t('generateFigureCol_serviceDays')}</th>
            <th className={head}>{t('generateFigureCol_earned')}</th>
            <th className={head}>{t('generateFigureCol_carryDays')}</th>
            <th className={head}>{t('generateFigureCol_actualCarry')}</th>
            <th className={head}>{t('generateFigureCol_maxBalance')}</th>
            <th className={head}>{t('generateFigureCol_existing')}</th>
            <th className={head}>{t('generateFigureCol_calculated')}</th>
            <th className={head}>{t('generateFigureCol_final')}</th>
            <th className="px-2 py-1 font-medium">{t('generateFigureCol_warning')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border text-muted-foreground">
          {lines.map(({ leaveTypeId, leaveTypeName, reason, figures: f }) => {
            const tier = f.tier ? tierLabelParts(f.tier) : null;
            return (
              <tr key={leaveTypeId} data-leave-type={leaveTypeId}>
                <th scope="row" className="px-2 py-1 font-medium whitespace-nowrap text-foreground">{leaveTypeName}</th>
                <td className="px-2 py-1 whitespace-nowrap">{f.entitlementTable ?? '—'}</td>
                <td className={cell}>{t('generateFigureYears', { count: f.serviceYears })}</td>
                <td className="px-2 py-1 whitespace-nowrap">
                  {tier == null
                    ? '—'
                    : tier.key === 'generateFigureTierOpen'
                      ? t('generateFigureTierOpen', tier.values)
                      : t('generateFigureTierRange', tier.values)}
                </td>
                <td className={cell}>{fmtDays(f.annualEntitlement)}</td>
                <td className={cell}>{f.eligibleServiceDays}</td>
                <td className={cell}>{fmtDays(f.earnedToDate)}</td>
                <td className={cell}>
                  {f.carryForwardDays == null
                    ? '—'
                    : f.carryForwardPercent != null
                      ? f.carryForwardDays > 0
                        ? t('generateFigureCarryPercent', { percent: f.carryForwardPercent, days: fmtDays(f.carryForwardDays) })
                        : t('generateFigureCarryPercentOnly', { percent: f.carryForwardPercent })
                      : fmtDays(f.carryForwardDays)}
                </td>
                <td className={cell}>{fmtDays(f.actualCarryForward)}</td>
                <td className={cell}>{f.maximumBalance == null ? t('generateFigureNoLimit') : fmtDays(f.maximumBalance)}</td>
                <td className={cell}>{fmtDays(f.existingBalance)}</td>
                <td className={cell}>{fmtDays(f.calculatedEntitlement)}</td>
                <td className={cn(cell, 'font-medium text-foreground')}>{fmtDays(f.finalBalance)}</td>
                <td className="min-w-48 px-2 py-1">
                  {reason && (
                    <span className="block">
                      {t(reason.key as Parameters<typeof t>[0])}
                      {reason.fix && (
                        <>
                          {' '}
                          <Link href={GENERATION_FIX_LINKS[reason.fix]} className="font-medium text-primary underline underline-offset-2">
                            {t('generateResultFix')}
                          </Link>
                        </>
                      )}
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
