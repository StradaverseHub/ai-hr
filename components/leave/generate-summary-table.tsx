'use client';

/**
 * GENERATE ENTITLEMENT, WHAT THE RUN GIVES ONE EMPLOYEE (board 790f6fbc): the table at the top of their details in step 3, one
 * row for each leave type, and under it how a Monthly Accrual figure comes about.
 *
 * Every figure is the engines' own (`LeaveGenerationLineSummary`, core/leave-generation.ts), the additional days as well. This
 * file prints them and works nothing out.
 */
import { useLocale, useTranslations } from 'next-intl';
import { tableAmountCls } from '@/components/ui';
import { formatDays } from '@/lib/day-format';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import { generationMonthKey } from '@/lib/leave-generation-month';
import type { GenerationSummaryLine } from '@/lib/leave-generation-results';
import { cn } from '@/lib/utils';

/** `admin.leave` keys, the words of the Earning Method step. Any other method gives its leave up front. */
const METHOD_KEY: Record<string, string> = {
  earned_monthly: 'subStep.earningByMonth',
  earned_daily: 'subStep.earningDaily',
  earned_quarterly: 'earnedMethodQuarterly',
  earned_yearly: 'subStep.earningYearlyLegacy',
  earned_yearly_end: 'subStep.earningYearlyEndName',
};

export function GenerateSummaryTable({ lines, year, employeeName }: { lines: readonly GenerationSummaryLine[]; year: number; employeeName: string }) {
  const t = useTranslations('admin.leave');
  const tSummary = useTranslations('admin.leaveGenerate.summary');
  const tLeaveType = useTranslations('admin.leaveAdjustments.balances');
  const locale = useLocale();
  const cell = 'px-3 py-2';
  // It is inside the list of employees, whose headings stay on one line. These are sentences, so they wrap, or the last
  // figure cannot be read beside the leave type on a phone.
  const head = cn(cell, 'align-bottom font-medium whitespace-normal!');
  const amount = cn(cell, tableAmountCls);
  /** The leave type stays in view. */
  const frozen = 'sticky left-0 z-10 border-r border-border';
  const method = (value: string | null) =>
    value === null ? t('subStep.earningNotConfigured') : t((METHOD_KEY[value] ?? 'subStep.earningNone') as Parameters<typeof t>[0]);
  return (
    <div className="space-y-2">
      {/* It scrolls sideways on a phone, so the keyboard must be able to reach it. */}
      <div tabIndex={0} className="overflow-x-auto rounded-md border border-border bg-card">
        <table aria-label={tSummary('aria', { name: employeeName })} data-testid="generate-summary-table" className="w-full min-w-[40rem] text-left text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={cn(head, frozen, 'bg-muted')}>{tLeaveType('leaveType')}</th>
              <th scope="col" className={head}>{t('subStep.earning')}</th>
              <th scope="col" className={head}>{tSummary('month')}</th>
              <th scope="col" className={cn(head, 'text-right')}>{tSummary('earned')}</th>
              <th scope="col" className={cn(head, 'text-right')}>{tSummary('existing')}</th>
              <th scope="col" className={cn(head, 'text-right')}>{tSummary('additional')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {lines.map(({ leaveTypeId, leaveTypeName, summary: s }) => (
              <tr key={leaveTypeId} data-leave-type={leaveTypeId}>
                <th scope="row" className={cn(cell, frozen, 'bg-card font-semibold')}>{leaveTypeName}</th>
                <td className={cell}>{method(s.earningMethod)}</td>
                <td className={cn(cell, s.untilMonth === null && 'text-muted-foreground')}>
                  {s.untilMonth === null ? tSummary('notUsed') : formatPayPeriodMonth(generationMonthKey(year, s.untilMonth), locale)}
                </td>
                <td className={amount}>{formatDays(s.earnedToDate)}</td>
                <td className={amount}>{formatDays(s.existing)}</td>
                <td className={cn(amount, s.additional > 0 && 'font-semibold text-emerald-700 dark:text-emerald-400')}>{formatDays(s.additional)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lines.map(({ leaveTypeId, leaveTypeName: type, summary: { working: w, earnedToDate, untilMonth } }) => {
        if (!w) return null;
        const said = w.firstYearAtOnce
          ? untilMonth === null ? null : tSummary('firstYear', { type })
          : w.method === 'earned_monthly' && w.periods !== null
            ? tSummary('working', { type, annual: formatDays(w.annualDays), months: w.periods, result: formatDays(w.beforeLimits) })
            : null;
        if (!said) return null;
        return (
          <p key={leaveTypeId} data-working={leaveTypeId} className="text-xs text-muted-foreground">
            {said}
            {earnedToDate !== w.beforeLimits ? ` ${tSummary('adjusted', { result: formatDays(earnedToDate) })}` : null}
          </p>
        );
      })}
    </div>
  );
}
