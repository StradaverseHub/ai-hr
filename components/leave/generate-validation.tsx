'use client';

/**
 * GENERATE ENTITLEMENT, STEP 3: what the run would do, before anything is written (boards 9e2b2778, e5018593, ae9af453).
 *
 * EVERYTHING HERE IS ONE ANSWER. The figures, the choices, the days and the employees all come from the same rehearsal, which
 * runs the real calculation with nothing written, and `run` holds the answer together with the question it answers. This file
 * formats and filters; it works nothing out.
 */
import { useMemo, type ReactNode } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { EMPLOYEES_PAGE } from '@/components/leave/generate-employee-panes';
import { GenerateResultsList } from '@/components/leave/generate-results-list';
import { usePagedRows } from '@/components/leave/generate-rows';
import { PagedSearchPager } from '@/components/paged-search';
import { tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { LeaveGenerationResult } from '@/core/leave-generation';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { criteriaTags, type CriteriaValues } from '@/lib/criteria-values';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import { generationMonthKey, generationMonthName } from '@/lib/leave-generation-month';
import {
  GENERATION_RESULT_FILTERS,
  generationStatusInFilter,
  previewResultRows,
  type GenerationFigures,
  type GenerationResultFilter,
} from '@/lib/leave-generation-results';
import { cn } from '@/lib/utils';

/** What the form asks a rehearsal of: the values it would post. */
export type GenerationQuestion = {
  year: number;
  leaveTypeIds: string[];
  targetMode: 'criteria' | 'individual';
  criteria: CriteriaValues;
  employmentIds: string[];
  /** 790f6fbc — only while a leave type in the run uses Monthly Accrual. */
  untilMonth?: number;
};
/** One rehearsal, with the question it answers. */
export type GenerationRun = { asked: GenerationQuestion; result: LeaveGenerationResult; figures: GenerationFigures };

type Opt = { value: string; label: string };

/** Employees named one by one in the choices; the rest are a number. Step 3 lists everybody. */
const NAMED = 10;

const FIGURE_CLS: Record<(typeof GENERATION_RESULT_FILTERS)[number], string> = {
  all: '',
  granted: 'text-emerald-700 dark:text-emerald-400',
  not_granted: 'text-destructive',
  not_included: 'text-amber-700 dark:text-amber-400',
};

export function GenerateValidation({
  run,
  leaveTypes,
  sections,
  reviewNotice,
  filter,
  onFilter,
  onTitle,
}: {
  run: GenerationRun;
  leaveTypes: readonly Opt[];
  sections: readonly CriteriaSection[];
  /** Why the run would be refused: employees whose records need a review first. */
  reviewNotice: ReactNode;
  filter: GenerationResultFilter;
  onFilter: (filter: GenerationResultFilter) => void;
  /** Takes the heading of the results, for "Show them" in step 4. */
  onTitle: (el: HTMLHeadingElement | null) => void;
}) {
  const t = useTranslations('admin.leave');
  const tCheck = useTranslations('admin.leaveGenerate.check');
  const tMonth = useTranslations('admin.leaveGenerate.month');
  const locale = useLocale();
  const { asked, result, figures } = run;
  const all = useMemo(() => previewResultRows(result), [result]);
  const rows = useMemo(() => all.filter((r) => generationStatusInFilter(r.status, filter)), [all, filter]);
  const typeNames = chosenTypes(asked, leaveTypes);
  const filters = asked.targetMode === 'criteria' ? chosenFilters(sections, asked.criteria).length : 0;

  const cards = {
    all: { label: tCheck('all'), value: figures.matched, note: tCheck('allNote') },
    granted: {
      label: t('generateResultStatus_granted_plain'),
      value: figures.granted + figures.alreadyGranted,
      note: tCheck('grantedNote', { fresh: figures.granted, already: figures.alreadyGranted }),
    },
    not_granted: { label: t('generateValidationNotGranted'), value: figures.notGranted, note: tCheck('notGrantedNote') },
    not_included: { label: t('generateValidationNotIncluded'), value: figures.notIncluded, note: tCheck('notIncludedNote') },
  };

  return (
    <div className="space-y-6">
      <div role="group" aria-label={t('generateResultsFilterAria')} data-testid="generate-cards" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {GENERATION_RESULT_FILTERS.map((key) => {
          const pressed = filter === key || (filter === 'to_review' && (key === 'not_granted' || key === 'not_included'));
          return (
            <button
              key={key}
              type="button"
              aria-pressed={pressed}
              data-filter={key}
              onClick={() => onFilter(key)}
              className={cn(
                'flex min-w-0 flex-col rounded-lg border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/50 [overflow-wrap:anywhere]',
                pressed ? 'border-foreground ring-1 ring-foreground' : 'border-border',
              )}
            >
              <span className="block text-sm font-medium">{cards[key].label}</span>
              <span data-figure={key} className={cn('block text-2xl font-semibold tabular-nums', FIGURE_CLS[key])}>{cards[key].value}</span>
              <span className="block min-h-8 text-xs text-muted-foreground">{cards[key].note}</span>
            </button>
          );
        })}
      </div>

      {reviewNotice}
      <AccrualNotices run={run} />

      <div className="grid items-start gap-3 lg:grid-cols-2">
        <Fold
          title={t('generateReviewTitle')}
          note={[
            asked.year,
            result.untilMonth === undefined ? null : tMonth('until', { month: generationMonthName(result.untilMonth, locale) }),
            typeNames.length ? t('generateReviewTypeCount', { count: typeNames.length }) : t('generateReviewAllTypes'),
            asked.targetMode === 'criteria' ? t('adjustmentsByCriteria') : t('adjustmentsByIndividual'),
            asked.targetMode === 'criteria' ? t('generateLiveFiltersInUse', { count: filters }) : null,
          ]
            .filter(Boolean)
            .join(', ')}
          testId="generate-choices"
        >
          <GenerateChoices run={run} leaveTypes={leaveTypes} sections={sections} treatment />
        </Fold>
        <Fold title={t('generateGrantTitle')} note={tCheck('grantNote')} testId="generate-grant">
          <GrantTables run={run} />
        </Fold>
      </div>

      {figures.toReview === 0 && figures.matched > 0 ? <p className="text-sm text-muted-foreground">{t('generateIssuesNone')}</p> : null}
      <GenerateResultsList rows={rows} year={result.year} title={t('generateResultsTitle')} size={EMPLOYEES_PAGE} newDays onTitle={onTitle} />
      {result.decidedBy.length ? <DecidedBy lines={result.decidedBy} /> : null}
    </div>
  );
}

/** A heading that opens. What it holds is one click away, and closed it says what is in it. */
function Fold({ title, note, testId, children }: { title: string; note?: string; testId: string; children: ReactNode }) {
  return (
    <details data-testid={testId} className="min-w-0 rounded-lg border border-border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm">
        <span className="font-semibold">{title}</span>
        {note ? <span className="ml-2 text-muted-foreground">{note}</span> : null}
      </summary>
      <div className="space-y-3 border-t border-border px-4 py-3">{children}</div>
    </details>
  );
}

const chosenTypes = (asked: GenerationQuestion, leaveTypes: readonly Opt[]) =>
  asked.leaveTypeIds.map((id) => leaveTypes.find((o) => o.value === id)?.label ?? id);

/** One entry for each filter in use, in the order of the form: its name and everything chosen in it. */
function chosenFilters(sections: readonly CriteriaSection[], values: CriteriaValues): { name: string; label: string; values: string }[] {
  const names = new Set(criteriaTags(sections, values).map((tag) => tag.field.name));
  return sections.flatMap((s) =>
    s.fields
      .filter((f) => names.has(f.name))
      .map((f) => {
        const held = values[f.name];
        const shown = Array.isArray(held)
          ? held.map((v) => f.options?.find((o) => o.value === v)?.label ?? v)
          : [f.kind === 'date' ? formatDmy(held) : held];
        return { name: f.name, label: f.label, values: shown.join(', ') };
      }),
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-border text-sm">{children}</dl>;
}
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium sm:ml-auto sm:max-w-[70%] sm:text-right [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** What the rehearsal was asked: the year, the leave types by name, and the filters or the people chosen. */
export function GenerateChoices({
  run,
  leaveTypes,
  sections,
  treatment = false,
}: {
  run: GenerationRun;
  leaveTypes: readonly Opt[];
  sections: readonly CriteriaSection[];
  /** Also how joiners and leavers are treated, which HR does not choose. */
  treatment?: boolean;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const locale = useLocale();
  const { asked, result } = run;
  const types = chosenTypes(asked, leaveTypes);
  const filters = chosenFilters(sections, asked.criteria);
  const known = new Set(result.employees.map((e) => e.employmentId));
  const unread = asked.employmentIds.filter((id) => !known.has(id));
  return (
    <Facts>
      <Fact label={tGenerate('year')}>{asked.year}</Fact>
      {result.untilMonth !== undefined ? (
        <Fact label={tGenerate('month.label')}>{formatPayPeriodMonth(generationMonthKey(asked.year, result.untilMonth), locale)}</Fact>
      ) : null}
      <Fact label={tGenerate('types.label')}>{types.length ? types.join(', ') : t('generateReviewAllTypes')}</Fact>
      {treatment ? (
        <>
          <Fact label={t('generateTreatmentJoiners')}>{t('generateReviewJoiners')}</Fact>
          <Fact label={t('generateTreatmentLeavers')}>{t('generateReviewLeavers')}</Fact>
        </>
      ) : null}
      <Fact label={t('adjustmentsSelectionMethod')}>{asked.targetMode === 'criteria' ? t('adjustmentsByCriteria') : t('adjustmentsByIndividual')}</Fact>
      {asked.targetMode === 'criteria' ? (
        <Fact label={t('generateReviewCriteria')}>
          {filters.length
            ? filters.map((f) => <span key={f.name} className="block">{t('generateReviewCriterion', { label: f.label, values: f.values })}</span>)
            : t('generateReviewCriteriaNone')}
        </Fact>
      ) : (
        <Fact label={t('generateReviewEmployeesChosen')}>
          {result.employees.slice(0, NAMED).map((e) => [e.name, e.employeeCode].filter(Boolean).join(' · ')).join(', ')}
          {result.employees.length > NAMED ? ` ${t('generateReviewMore', { count: result.employees.length - NAMED })}` : null}
          {result.employees.length + unread.length === 0 ? t('generateReviewEmployeesNone') : null}
          {unread.length ? <span className="block text-destructive">{t('generatePasteUnmatched', { list: unread.join(', ') })}</span> : null}
        </Fact>
      )}
    </Facts>
  );
}

/** What needs reading about leave earned over the year, always in view (e5018593): it failed, was held back, or cannot be added. */
function AccrualNotices({ run }: { run: GenerationRun }) {
  const t = useTranslations('admin.leave');
  const { accrual, year } = run.result;
  if (!accrual) return null;
  const failed = accrual.annualLeaveLines > 0 && !accrual.skippedFutureYear && accrual.error !== null;
  if (!failed && !accrual.heldBackNextYearStarted && !accrual.notAnnualLeaveLines) return null;
  return (
    <div className="space-y-2 border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" data-testid="generate-accrual-notices">
      {failed ? (
        // Said before the run is started, with the way to the tool that adds the days once the entitlement is in.
        <p className="text-destructive">
          {accrual.failedLeaveTypes ? t('generateAccrualFailedMonth', { types: accrual.failedLeaveTypes.join(', '), reason: accrual.error ?? '' }) : t.rich(accrual.otherTypes ? 'generateAccrualFailedAny' : 'generateAccrualFailed', {
            reason: accrual.error ?? '',
            link: (chunks) => (
              <Link href="/admin/leave-config/earned-accrual" className="font-medium underline underline-offset-4">
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : null}
      {accrual.heldBackNextYearStarted ? (
        <p>
          {accrual.month
            ? t('generateAccrualHeldBackMonth', { count: accrual.heldBackNextYearStarted, year })
            : t('generateAccrualHeldBack', { count: accrual.heldBackNextYearStarted, year, nextYear: year + 1 })}
        </p>
      ) : null}
      {accrual.notAnnualLeaveLines ? <p>{t('generateAccrualNotAnnualLeave', { count: accrual.notAnnualLeaveLines })}</p> : null}
    </div>
  );
}

/** Both parts of the run by leave type: what it grants, and the earned days the same run adds (e5018593). */
function GrantTables({ run }: { run: GenerationRun }) {
  const t = useTranslations('admin.leave');
  const { lines, accrual, year } = run.result;
  /** 54667f1a — "earned leave" once another type than Annual Leave earns in this run; "earned Annual Leave" as before otherwise. */
  const accrualTitle = t(accrual?.otherTypes ? 'generateAccrualTitleAny' : 'generateAccrualTitle');
  /** A tally of the engine's own granted lines; an employee has one line for a leave type. */
  const granted = useMemo(() => {
    const byType = new Map<string, { id: string; name: string; employees: number; days: number }>();
    for (const l of lines) {
      if (l.outcome !== 'granted') continue;
      const row = byType.get(l.leaveTypeId) ?? { id: l.leaveTypeId, name: l.leaveTypeName, employees: 0, days: 0 };
      row.employees += 1;
      row.days = Math.round((row.days + l.days) * 100) / 100;
      byType.set(l.leaveTypeId, row);
    }
    return [...byType.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [lines]);
  return (
    <>
      {granted.length ? (
        <Amounts
          label={t('generateGrantTitle')}
          head={[t('generateIssuesType'), t('generateGrantColEmployees'), t('generateGrantColDays')]}
          rows={granted.map((r) => ({ id: r.id, cells: [r.name, r.employees, formatDays(r.days)] }))}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t('generateGrantNone')}</p>
      )}
      {accrual && accrual.annualLeaveLines > 0 && (accrual.skippedFutureYear || accrual.error === null || accrual.byLeaveType.length > 0) ? (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">{accrualTitle}</h4>
          {accrual.skippedFutureYear ? (
            <p className="text-sm text-muted-foreground">{t(accrual.otherTypes ? 'generateAccrualFutureAny' : 'generateAccrualFuture', { year })}</p>
          ) : accrual.byLeaveType.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('generateAccrualNothing', { date: accrual.asOf ?? '' })}</p>
          ) : (
            <>
              <Amounts
                label={accrualTitle}
                head={[t('generateIssuesType'), t('generateAccrualColToppedUp'), t('generateAccrualColUpToDate'), t('generateGrantColDays')]}
                rows={accrual.byLeaveType.map((r) => ({ id: r.leaveTypeId, cells: [r.leaveTypeName, r.posted, r.upToDate, formatDays(r.days)] }))}
              />
              <p className="text-xs text-muted-foreground">
                {accrual.month && accrual.month.asOf !== accrual.asOf
                  ? t('generateAccrualAsAtMonth', { monthDate: formatDmy(accrual.month.asOf), date: formatDmy(accrual.asOf) })
                  : t(accrual.otherTypes ? 'generateAccrualAsAtAny' : 'generateAccrualAsAt', { date: accrual.asOf ?? '' })}
              </p>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}

/** A leave type and its numbers. */
function Amounts({ label, head, rows }: { label: string; head: string[]; rows: { id: string; cells: (string | number)[] }[] }) {
  return (
    <div className={tableWrapCls}>
      <table aria-label={label} className="w-full text-sm">
        <thead className={theadCls}>
          <tr>
            {head.map((text, i) => <th key={text} scope="col" className={cn(thCls, i > 0 && 'text-right')}>{text}</th>)}
          </tr>
        </thead>
        <tbody className={tbodyCls}>
          {rows.map((row) => (
            <tr key={row.id}>
              {row.cells.map((value, i) => <td key={head[i]} className={cn('px-3 py-2', i > 0 && tableAmountCls)}>{value}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const everyLine = () => true;

/**
 * 6e9a126e — which entitlement rule decided each employee. r193: no rule is not a missing rule, it is a leave type whose one
 * table needs none, and it has a sentence of its own.
 */
function DecidedBy({ lines }: { lines: LeaveGenerationResult['decidedBy'] }) {
  const t = useTranslations('admin.leave');
  const { list, shown } = usePagedRows(lines, EMPLOYEES_PAGE, everyLine);
  return (
    <Fold title={t('generateDecidedByTitle')} testId="generate-decided-by">
      <p className="text-sm text-muted-foreground">{t('generateDecidedByNote')}</p>
      <ul className="space-y-1 text-sm">
        {shown.map((d) => (
          <li key={d.employmentId}>
            {d.ruleName == null
              ? t('generateDecidedBySoleLine', { template: d.templateName })
              : t('generateDecidedByLine', { rule: d.ruleName, template: d.templateName, also: d.alsoMatched })}
          </li>
        ))}
      </ul>
      <PagedSearchPager list={list} />
    </Fold>
  );
}
