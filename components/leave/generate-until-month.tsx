'use client';

/**
 * GENERATE ENTITLEMENT UNTIL MONTH (board 790f6fbc): the month Annual Leave with Monthly Accrual is generated until.
 *
 * Which months can be chosen is lib/leave-generation-month.ts's answer, the one the server checks again. A month that has not
 * started is in the list and cannot be chosen, with the reason in words below it.
 *
 * IT HOLDS STILL. While no leave type in the run uses Monthly Accrual it keeps its place, unseen and unreachable, and posts
 * nothing: choosing a leave type moves nothing on the page. The reason has the height of its longest text, so neither does
 * choosing a year.
 */
import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { GENERATION_MONTHS, canGenerateUntilMonth, generationMonthName, lastStartedMonth } from '@/lib/leave-generation-month';
import { cn } from '@/lib/utils';

export function UntilMonthField({
  year,
  today,
  month,
  typeNames,
  onChange,
}: {
  year: number;
  /** A Malaysian calendar day, from the server. */
  today: string;
  /** Null for a year that has not started. */
  month: number | null;
  /** The leave types in this run the month applies to. None = the field is not used. */
  typeNames: readonly string[];
  onChange: (month: number) => void;
}) {
  const t = useTranslations('admin.leaveGenerate.month');
  const locale = useLocale();
  const hint = useId();
  const used = typeNames.length > 0;
  const name = (m: number) => generationMonthName(m, locale);
  const thisYear = Number(today.slice(0, 4));
  const started = lastStartedMonth(thisYear, today);
  /** One of them is the answer for the chosen year; the others keep its room. */
  const reasons = [
    { shown: year === thisYear, text: started < 12 ? t('notStarted', { count: 12 - started, from: name(started + 1), to: name(12) }) : '' },
    { shown: year < thisYear, text: t('yearOver', { year }) },
    { shown: year > thisYear, text: t('yearNotStarted', { year }) },
  ];
  return (
    <div className={cn('max-w-xs', !used && 'invisible')} data-testid="generate-until-month" data-used={used}>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">{t('label')}</span>
        <select
          name="untilMonth"
          value={month ?? ''}
          disabled={!used || month === null}
          aria-describedby={hint}
          onChange={(e) => onChange(Number(e.target.value))}
          className={inputCls}
        >
          {month === null ? <option value="">{t('none')}</option> : null}
          {GENERATION_MONTHS.map((m) =>
            canGenerateUntilMonth(year, m, today)
              ? <option key={m} value={m}>{name(m)}</option>
              : <option key={m} value={m} disabled>{t('notEarned', { month: name(m) })}</option>,
          )}
        </select>
      </label>
      <div id={hint} className="mt-1.5 text-xs text-muted-foreground">
        <p>{t('usedFor', { types: typeNames.join(', ') })}</p>
        <div className="grid">
          {reasons.map((r, i) => <p key={i} aria-hidden={!r.shown || undefined} className={cn('col-start-1 row-start-1', !r.shown && 'invisible')}>{r.text}</p>)}
        </div>
      </div>
    </div>
  );
}
