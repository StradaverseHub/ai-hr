'use client';

/**
 * GENERATE ENTITLEMENT, STEP 3: what the run would do, before anything is written (boards 9e2b2778, e5018593, ae9af453, fed8129b).
 *
 * EVERYTHING HERE IS ONE ANSWER. The counts, the days and the employees all come from the same check, which runs the real
 * calculation with nothing written, and `run` holds the answer together with the question it answers. This file formats it; it
 * works nothing out.
 *
 * The choices are named once, in two short lines. Step 4 lists them in full.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { GeneratePeople, PeopleFigures, type LoadPeople } from '@/components/leave/generate-people';
import { tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { criteriaTags, type CriteriaValues } from '@/lib/criteria-values';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import { generationMonthKey, generationMonthName } from '@/lib/leave-generation-month';
import type { GenerationPersonStatus } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';
import type { LeaveGenerationPreview } from '@/packs/leave/service';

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
/** One rehearsal, with the question it answers. `n` tells it from the one before. */
export type GenerationRun = { asked: GenerationQuestion; result: LeaveGenerationPreview; n: number };

type Opt = { value: string; label: string };

export function GenerateValidation({
  run,
  leaveTypes,
  sections,
  filter,
  onFilter,
  load,
  active,
  onTitle,
}: {
  run: GenerationRun;
  leaveTypes: readonly Opt[];
  sections: readonly CriteriaSection[];
  /** The one status listed; null for everybody. */
  filter: GenerationPersonStatus | null;
  onFilter: (filter: GenerationPersonStatus | null) => void;
  /** Another page of this answer. */
  load: LoadPeople;
  /** False while another step is on screen. */
  active: boolean;
  /** Takes the heading of the employees, for "Show them" in step 4. */
  onTitle: (el: HTMLHeadingElement | null) => void;
}) {
  const t = useTranslations('admin.leave');
  const tCheck = useTranslations('admin.leaveGenerate.check');
  const tPeople = useTranslations('admin.leaveGenerate.people');
  const { asked, result } = run;
  return (
    <div className="space-y-5">
      <PeopleFigures people={result.people} />
      <p className="border-l-4 border-blue-500 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-200">{tPeople('notice')}</p>
      <AccrualNotices run={run} />
      <GeneratePeople
        key={run.n}
        people={result.people}
        year={asked.year}
        title={t('generateResultsTitle')}
        filter={filter}
        onFilter={onFilter}
        first={result.first}
        load={load}
        active={active}
        onTitle={onTitle}
      />
      <Fold title={t('generateGrantTitle')} note={tCheck('grantNote')} testId="generate-grant">
        <GrantTables run={run} />
      </Fold>
    </div>
  );
}

/** The choices of this check in two short lines, beside the heading of step 3. */
export function ChoicesInShort({ run, leaveTypes, sections }: { run: GenerationRun; leaveTypes: readonly Opt[]; sections: readonly CriteriaSection[] }) {
  const t = useTranslations('admin.leave');
  const tCheck = useTranslations('admin.leaveGenerate.check');
  const tMonth = useTranslations('admin.leaveGenerate.month');
  const locale = useLocale();
  const { asked, result } = run;
  const types = chosenTypes(asked, leaveTypes);
  const filters = chosenFilters(sections, asked.criteria);
  const what = [
    tCheck('leaveYear', { year: asked.year }),
    result.untilMonth === undefined ? null : tMonth('until', { month: generationMonthName(result.untilMonth, locale) }),
    types.length ? types.join(', ') : t('generateReviewAllTypes'),
  ].filter(Boolean).join(', ');
  const who =
    asked.targetMode === 'individual'
      ? t('adjustmentsByIndividual')
      : filters.length
        ? filters.map((f) => t('generateReviewCriterion', { label: f.label, values: f.values })).join('; ')
        : tCheck('everyone');
  return (
    <div className="min-w-0 text-sm text-muted-foreground sm:max-w-[50%] sm:text-right [overflow-wrap:anywhere]" data-testid="generate-choices">
      <p className="line-clamp-2" title={what}>{what}</p>
      <p className="line-clamp-2" title={who}>{who}</p>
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
export function GenerateChoices({ run, leaveTypes, sections }: { run: GenerationRun; leaveTypes: readonly Opt[]; sections: readonly CriteriaSection[] }) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const locale = useLocale();
  const { asked, result } = run;
  const types = chosenTypes(asked, leaveTypes);
  const filters = chosenFilters(sections, asked.criteria);
  const { names, more, unread } = result.picked ?? { names: [], more: 0, unread: [] };
  return (
    <Facts>
      <Fact label={tGenerate('year')}>{asked.year}</Fact>
      {result.untilMonth !== undefined ? (
        <Fact label={tGenerate('month.label')}>{formatPayPeriodMonth(generationMonthKey(asked.year, result.untilMonth), locale)}</Fact>
      ) : null}
      <Fact label={tGenerate('types.label')}>{types.length ? types.join(', ') : t('generateReviewAllTypes')}</Fact>
      <Fact label={t('adjustmentsSelectionMethod')}>{asked.targetMode === 'criteria' ? t('adjustmentsByCriteria') : t('adjustmentsByIndividual')}</Fact>
      {asked.targetMode === 'criteria' ? (
        <Fact label={t('generateReviewCriteria')}>
          {filters.length
            ? filters.map((f) => <span key={f.name} className="block">{t('generateReviewCriterion', { label: f.label, values: f.values })}</span>)
            : t('generateReviewCriteriaNone')}
        </Fact>
      ) : (
        <Fact label={t('generateReviewEmployeesChosen')}>
          {names.join(', ')}
          {more > 0 ? ` ${t('generateReviewMore', { count: more })}` : null}
          {names.length + unread.length === 0 ? t('generateReviewEmployeesNone') : null}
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
  const { granted, accrual, year } = run.result;
  /** 54667f1a — "earned leave" once another type than Annual Leave earns in this run; "earned Annual Leave" as before otherwise. */
  const accrualTitle = t(accrual?.otherTypes ? 'generateAccrualTitleAny' : 'generateAccrualTitle');
  return (
    <>
      {granted.length ? (
        <Amounts
          label={t('generateGrantTitle')}
          head={[t('generateIssuesType'), t('generateGrantColEmployees'), t('generateGrantColDays')]}
          rows={granted.map((r) => ({ id: r.leaveTypeId, cells: [r.leaveTypeName, r.employees, formatDays(r.days)] }))}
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
