'use client';

/**
 * The rule under the total of the Replacement Credit form (29246f3d Point 3): what the credit above it was worked out by, from the
 * SAME figures the rows are assessed with, so the sentence and the credit cannot describe different rules.
 *
 * cc6006e7 stage 2: a company may have its own table for each kind of day, and versions of them. While a version is still the
 * two steps every company began with, the sentence is the one it always was; otherwise each kind of day is said with its rows. The
 * version is chosen by the dates in the form, as the credit is. When more than one version can apply, the longest sentence is laid
 * unseen under the one shown, so choosing another date does not change the height.
 */
import { useTranslations } from 'next-intl';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import { conversionVersionOn, twoStepMinutes, type ConversionStep, type ConversionVersion, type ReplacementCreditRules } from '@/lib/replacement-credit-conversion';
import { cn } from '@/lib/utils';

export function CreditRuleNote({ rules, workedDates, today }: { rules: ReplacementCreditRules; workedDates: string[]; today: string }) {
  const t = useTranslations('replacementRequest');
  // A worked date is never after today, so a version that has not started cannot apply.
  const usable = rules.versions.filter((v) => v.startsOn === null || v.startsOn <= today);
  const shown = [...new Set((workedDates.length ? workedDates : [today]).map((date) => conversionVersionOn(rules.versions, date)))]
    .sort((a, b) => (a.startsOn ?? '').localeCompare(b.startsOn ?? ''));
  const deducted = { breakTime: formatMinutesToHM(rules.extendedBreakMinutes), graceTime: formatMinutesToHM(rules.extendedGraceMinutes) };
  const steps = (list: readonly ConversionStep[]) =>
    list.length ? list.map((s) => t('table.ruleStep', { time: formatMinutesToHM(s.from), days: formatDays(s.days) })).join(', ') : t('table.ruleNone');
  const sentence = (v: ConversionVersion) => {
    const two = twoStepMinutes(v.tables);
    const rule = two
      ? t('table.companyRule', { half: formatMinutesToHM(two.halfDayMinutes), full: formatMinutesToHM(two.fullDayMinutes), ...deducted })
      : t('table.companyRuleTables', { workday: steps(v.tables.workday), offDay: steps(v.tables.off_day), restDay: steps(v.tables.rest_day), holiday: steps(v.tables.holiday), ...deducted });
    if (usable.length < 2) return rule;
    const next = usable[usable.indexOf(v) + 1]?.startsOn;
    return v.startsOn ? t('table.ruleFrom', { date: formatDmy(v.startsOn), rule }) : next ? t('table.ruleBefore', { date: formatDmy(next), rule }) : rule;
  };
  return (
    <div className="grid text-xs text-muted-foreground">
      {usable.length > 1
        ? usable.map((v) => (
            <span key={v.startsOn ?? 'first'} aria-hidden className="invisible [grid-area:1/1]">
              {sentence(v)}
            </span>
          ))
        : null}
      <p className="[grid-area:1/1]" data-testid="leave-credit-rule">
        {shown.map((v, i) => (
          <span key={v.startsOn ?? 'first'} className={cn(i > 0 && 'mt-1', shown.length > 1 && 'block')}>
            {sentence(v)}
          </span>
        ))}
      </p>
    </div>
  );
}
