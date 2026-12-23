import { getLocale, getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { Card } from '@/components/ui';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import { exactOvertimeMinutesText, overtimeCapAssessment, type OvertimeRecordSummary } from '@/lib/overtime-records';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import { monthOf, monthRange } from '@/lib/roster-month';
import { myOvertimePlanCounts, otMonthToDateDuration } from '@/packs/attendance/service';

/**
 * Board 9f7e15ef — the "This month" card, moved from the Apply screen to the top of Self Overtime. One component for
 * both faces: the full card on the main page and one line above the application form.
 *
 * Same figures as before the move. PLANNED counts what still stands (waiting and approved), APPROVED is the approvers'
 * figure, ACTUALLY CLOCKED is the overtime on the month's attendance records, and the limit is measured with recorded
 * overtime plus approved plans not counted yet. The plan figures come from one GROUP BY instead of the month's rows.
 */
export type OvertimeMonthFigures = {
  month: string;
  cap: Awaited<ReturnType<typeof otMonthToDateDuration>>;
  plans: Awaited<ReturnType<typeof myOvertimePlanCounts>>;
};

/** The two reads behind the card, for the month `date` falls in. Pages start them beside their own reads. */
export async function overtimeMonthFigures(s: SessionContext, employmentId: string, date: string): Promise<OvertimeMonthFigures> {
  const month = monthOf(date);
  const [cap, plans] = await Promise.all([
    otMonthToDateDuration(s, employmentId, date),
    myOvertimePlanCounts(s, employmentId, monthRange(month)),
  ]);
  return { month, cap, plans };
}

export async function OvertimeMonthCard({ figures, today, line = false }: {
  figures: OvertimeMonthFigures;
  today: string;
  /** One line above the application form instead of the full card. */
  line?: boolean;
}) {
  const t = await getTranslations('me'), tr = await getTranslations('attendance.overtimeRecords');
  const { cap, plans, month } = figures;
  const monthLabel = formatPayPeriodMonth(month, await getLocale());
  // The application form shows the month of its own date, which is not always this month.
  const title = month === monthOf(today) ? t('otCalThisMonth') : monthLabel;

  const group = (status: 'pending' | 'approved' | 'rejected' | 'cancelled') => plans.find((p) => p.status === status);
  const planned = formatMinutesToHM((group('pending')?.requestedMinutes ?? 0) + (group('approved')?.requestedMinutes ?? 0));
  const approved = formatMinutesToHM(group('approved')?.approvedMinutes ?? 0);
  // A recorded figure can carry a fraction of a minute. Whole minutes read as hours and minutes; the rest stay exact.
  const duration = (summary: OvertimeRecordSummary) => {
    const { numerator, denominator } = summary.knownMinutes;
    const whole = Number(numerator) / Number(denominator);
    return Number.isSafeInteger(whole) ? formatMinutesToHM(whole) : tr('minutes', { value: exactOvertimeMinutesText(summary.knownMinutes) });
  };
  const clocked = cap.recorded.complete ? duration(cap.recorded) : tr('unavailable');
  const limit = cap.total.complete
    ? t('otCalOfCap', { used: duration(cap.total), cap: formatMinutesToHM(cap.capMinutes) })
    : null;
  const assessment = overtimeCapAssessment(cap.total, 0, cap.capMinutes);

  if (line) {
    return (
      <Card className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3" data-overtime-month="line">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-xs tabular-nums text-muted-foreground">
          {[
            `${t('otCalPlannedHours')} ${planned}`,
            `${t('otCalApprovedHours')} ${approved}`,
            `${t('otCalClockedHours')} ${clocked}`,
            limit ?? `${t('otCalAgainstLimit')}: ${tr('unavailable')}`,
          ].join(' · ')}
        </p>
      </Card>
    );
  }

  const tile = 'rounded-md bg-muted/50 px-3 py-2.5';
  return (
    <Card className="p-4" data-overtime-month="card">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs text-muted-foreground">{monthLabel}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1fr_1fr_minmax(0,1.6fr)]">
        {([
          [t('otCalPlannedHours'), planned],
          [t('otCalApprovedHours'), approved],
          [t('otCalClockedHours'), clocked],
        ] as const).map(([label, value]) => (
          <div key={label} className={tile}>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
          </div>
        ))}
        <div className={`${tile} col-span-2 lg:col-span-1`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
            <span className="text-muted-foreground">{t('otCalAgainstLimit')}</span>
            <span className="tabular-nums">{limit ?? tr('unavailable')}</span>
          </div>
          {/* The bar repeats a figure written beside it, so it is hidden from a screen reader. */}
          <div aria-hidden="true" className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            {assessment.known && (
              <div
                className={`h-full rounded-full ${assessment.overCap === true ? 'bg-amber-500' : 'bg-primary'}`}
                style={{ width: `${assessment.percent}%` }}
              />
            )}
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {[
              t('otCalCountPending', { n: group('pending')?.count ?? 0 }),
              t('otCalCountApproved', { n: group('approved')?.count ?? 0 }),
              t('otCalCountRejected', { n: group('rejected')?.count ?? 0 }),
              t('otCalCountWithdrawn', { n: group('cancelled')?.count ?? 0 }),
            ].join(' · ')}
          </p>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">{t('otCalSummaryHelp')} {t('otPolicyPlanTotalsHelp')}</p>
    </Card>
  );
}
