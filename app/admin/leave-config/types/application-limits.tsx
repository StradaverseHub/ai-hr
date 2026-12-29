'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { inputCls } from '@/components/ui';
import { formatDayInput, normalizeDayFieldOnBlur } from '@/lib/day-format';
import { durationsForMinimum, LEAVE_MINIMUM_ROWS, leaveMinimumRowOf, type LeaveMinimumRow } from '@/lib/leave-durations';
import { cn } from '@/lib/utils';
import type { Action } from './leave-type-sub-forms';
import { TitleWithNote, type LongHelp } from './policy-box';
import { LIST_ROOM_CLS } from './leave-type-workspace';
import { TabCardForm } from './tab-save';

/** What the three limits store. The two maximums keep what they count: the unit, and the period. */
export type ApplicationLimits = {
  minDaysPerApplication: number | null;
  /** The part-day durations a leave type kept although its minimum does not stand for them (lib/leave-durations.ts); null for
   *  every leave type whose minimum decides, and then the table marks its row. */
  keptDurations: readonly string[] | null;
  maxConsecutiveDays: number | null;
  maxConsecutiveUnit: 'calendar_days' | 'working_days' | null;
  maxDaysPerLeaveYear: number | null;
  /** 'leave_year' | 'calendar_year' | 'employment'. NULL ⇒ leave year. */
  maxDaysPeriod: string | null;
  minDaysMessage: string;
};

/** The minimum that stands for each row, only to name what the row allows. */
const MINIMUM_OF_ROW: Record<LeaveMinimumRow, number | null> = { full: 1, half: 0.5, hours: null };

/** The row a typed minimum falls in; null while what is typed is not a minimum that can be saved. */
function rowOfTyped(text: string): LeaveMinimumRow | null {
  const value = text.trim();
  if (value === '') return leaveMinimumRowOf(null);
  const min = Number(value);
  return Number.isFinite(min) && min >= 0.5 && min % 0.5 === 0 ? leaveMinimumRowOf(min) : null;
}

/**
 * 54667f1a — APPLICATION LIMITS: how short and how long one application may be, and how many days in a year, in one card with
 * one form (markers `minDays=1`, `maxConsecutive=1`, `applicationLimits=1`: the minimum and the maximum are checked against
 * each other, so they are saved together). A blank field is "no limit" and says so.
 *
 * The minimum also decides which durations employees can choose. The table says which, and marks the row of the minimum as it
 * is typed: only the mark moves, nothing on the page does. `minDaysDurations=1` tells the server that the page said so; a page
 * from before this card posts its minimum without it and is refused (app/admin/actions.ts).
 */
export function ApplicationLimitsForm({ id, name, limits, emergency, action }: { id: string; name: string; limits: ApplicationLimits; emergency: boolean; action: Action }) {
  const t = useTranslations('admin.leave');
  const tRules = useTranslations('admin.leaveConfigTypes.step1Rules');
  const ids = useId();
  const stored = formatDayInput(limits.minDaysPerApplication);
  const [minimum, setMinimum] = useState<string>(stored);
  const [consecutive, setConsecutive] = useState<boolean>(limits.maxConsecutiveDays != null);
  const [yearly, setYearly] = useState<boolean>(limits.maxDaysPerLeaveYear != null);

  const durationList = (row: LeaveMinimumRow) => tRules(`choice.${row}`);
  const kept = limits.keptDurations;
  // A leave type that kept its durations is on no row of the table until another minimum is typed.
  const typedSame = minimum.trim() === '' ? limits.minDaysPerApplication == null : Number(minimum) === limits.minDaysPerApplication;
  const row = kept && typedSame ? null : rowOfTyped(minimum);

  return (
    // `relative`: it holds the hidden caption and status line, which would otherwise lengthen the page around the scrolling form.
    <TabCardForm kind="type" action={action} className="relative space-y-4 rounded-lg">
      <input type="hidden" name="id" value={id} />
      {/* preserve the name — this form does not edit it */}
      <input type="hidden" name="name" value={name} />
      {/* markers: this form touches the minimum (and the durations it decides), the maximum in one go, and the yearly maximum */}
      <input type="hidden" name="minDays" value="1" />
      <input type="hidden" name="minDaysDurations" value="1" />
      <input type="hidden" name="maxConsecutive" value="1" />
      <input type="hidden" name="applicationLimits" value="1" />
      {/* Three fields side by side with what each is counted in under it. Column by column, so the reading and the Tab order are
          the ones on a phone; the first row ends together, so a name that takes two lines keeps the fields level. */}
      <div className="grid gap-x-4 gap-y-2 md:grid-flow-col md:grid-cols-3 md:grid-rows-[auto_auto]">
        <LimitField id={`${ids}-min`} label={tRules('minDaysLabel')} more={[tRules('minDaysMore')]}>
          <input
            id={`${ids}-min`}
            name="minDaysPerApplication"
            type="number"
            min="0.5"
            step="0.5"
            defaultValue={stored}
            placeholder={tRules('minDaysPlaceholder')}
            aria-describedby={`${ids}-min-help ${ids}-choice`}
            onChange={(e) => setMinimum(e.currentTarget.value)}
            onBlur={normalizeDayFieldOnBlur}
            className={cn(inputCls, 'w-full')}
          />
        </LimitField>
        <p id={`${ids}-min-help`} className="pb-2 text-xs text-muted-foreground md:pb-0">{tRules('minDaysHelp')}</p>

        <LimitField id={`${ids}-consecutive`} label={t('conditionStep.maxConsecutiveLabel')} more={[t('conditionStep.maxConsecutiveHelp')]}>
          <input
            id={`${ids}-consecutive`}
            name="maxConsecutiveDays"
            type="number"
            min="0.5"
            step="0.5"
            defaultValue={formatDayInput(limits.maxConsecutiveDays)}
            placeholder={tRules('noLimit')}
            onChange={(e) => setConsecutive(e.currentTarget.value.trim() !== '')}
            onBlur={normalizeDayFieldOnBlur}
            className={cn(inputCls, 'w-full')}
          />
        </LimitField>
        {/* Greyed out in its place while there is no limit; disabled, it posts nothing, and the action clears the pair. */}
        <span className={LIST_ROOM_CLS}>
          <select
            name="maxConsecutiveUnit"
            aria-label={`${t('conditionStep.maxConsecutiveLabel')}: ${t('conditionStep.maxConsecutiveUnitLabel')}`}
            disabled={!consecutive}
            defaultValue={limits.maxConsecutiveUnit ?? 'calendar_days'}
            className={cn(inputCls, 'mb-2 w-full disabled:cursor-not-allowed disabled:opacity-50 md:mb-0')}
          >
            <option value="calendar_days">{t('conditionStep.maxConsecutiveUnitCalendar')}</option>
            <option value="working_days">{t('conditionStep.maxConsecutiveUnitWorking')}</option>
          </select>
        </span>

        <LimitField
          id={`${ids}-year`}
          label={t('conditionStep.applicationLimitYearLabel')}
          more={[t('conditionStep.applicationLimitHelp'), t('conditionStep.applicationLimitPeriodHelp')]}
        >
          <input
            id={`${ids}-year`}
            name="maxDaysPerLeaveYear"
            type="number"
            min="0.5"
            step="0.5"
            defaultValue={formatDayInput(limits.maxDaysPerLeaveYear)}
            placeholder={tRules('noLimit')}
            onChange={(e) => setYearly(e.currentTarget.value.trim() !== '')}
            onBlur={normalizeDayFieldOnBlur}
            className={cn(inputCls, 'w-full')}
          />
        </LimitField>
        <span className={LIST_ROOM_CLS}>
          <select
            name="maxDaysPeriod"
            aria-label={`${t('conditionStep.applicationLimitYearLabel')}: ${t('conditionStep.applicationLimitPeriodLabel')}`}
            disabled={!yearly}
            defaultValue={limits.maxDaysPeriod ?? 'leave_year'}
            className={cn(inputCls, 'w-full disabled:cursor-not-allowed disabled:opacity-50')}
          >
            <option value="leave_year">{t('conditionStep.applicationLimitPeriodLeaveYear')}</option>
            <option value="calendar_year">{t('conditionStep.applicationLimitPeriodCalendarYear')}</option>
            <option value="employment">{t('conditionStep.applicationLimitPeriodEmployment')}</option>
          </select>
        </span>
      </div>

      {kept ? (
        <p data-testid="kept-durations" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          {tRules('keptDurations', { list: [t('duration_full_day'), ...kept.map((d) => t(`duration_${d}`))].join(', ') })}
        </p>
      ) : null}

      {/* On a phone the two columns are as wide as each other and closer to their words, so that the longest word of each language
          stands in its own column; the headings may take two lines. */}
      <table
        data-testid="minimum-durations"
        data-wrap-headings
        className="w-full table-fixed border-collapse text-sm [overflow-wrap:anywhere] max-sm:[&_:is(th,td)]:px-2!"
      >
        <caption className="sr-only">{tRules('choiceCaption')}</caption>
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th scope="col" className="w-1/2 px-3 py-2 font-medium sm:w-2/5">{tRules('choiceMinimum')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{tRules('choiceDurations')}</th>
          </tr>
        </thead>
        <tbody>
          {LEAVE_MINIMUM_ROWS.map((key) => (
            <tr
              key={key}
              data-minimum-row={key}
              data-allows={['full_day', ...durationsForMinimum(MINIMUM_OF_ROW[key])].join(' ')}
              aria-current={row === key ? 'true' : undefined}
              className={cn('border-b border-border', row === key && 'bg-primary/10')}
            >
              <th scope="row" className="px-3 py-2.5 text-left align-top font-normal text-foreground">
                <span className="flex items-start gap-2">
                  {/* The mark is not colour alone, and its place is kept on every row. */}
                  <Check aria-hidden className={cn('mt-0.5 size-4 shrink-0 text-primary', row !== key && 'invisible')} />
                  <Weighted strong={row === key}>{tRules(`choiceRow.${key}`)}</Weighted>
                </span>
              </th>
              <td className="px-3 py-2.5 align-top text-foreground">
                <Weighted strong={row === key}>{durationList(key)}</Weighted>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* The marked row in words, for whoever types the minimum without seeing the table. */}
      <p id={`${ids}-choice`} role="status" data-testid="minimum-choice" className="sr-only">
        {row ? tRules('choiceNow', { list: durationList(row) }) : ''}
      </p>

      {emergency ? (
        <p data-testid="minimum-emergency" className="text-xs text-muted-foreground">{tRules('minDaysEmergency')}</p>
      ) : (
        <div className="space-y-1.5">
          <TitleWithNote title={tRules('minDaysMessageLabel')} more={[tRules('minDaysMessageHelp')]} htmlFor={`${ids}-message`} />
          <textarea
            id={`${ids}-message`}
            name="customMessageMinDays"
            maxLength={500}
            rows={2}
            defaultValue={limits.minDaysMessage}
            placeholder={t('customMessagePlaceholder')}
            className={inputCls}
          />
        </div>
      )}
    </TabCardForm>
  );
}

/** A field with its name above it and the longer explanation behind the "i" beside the name. */
function LimitField({ id, label, more, children }: { id: string; label: string; more: LongHelp; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col justify-end gap-1">
      <TitleWithNote title={label} more={more} htmlFor={id} />
      {children}
    </div>
  );
}

/** The marked row is set in bold. Its bold copy holds the room on every row, unseen and unread, so marking another row makes no
 *  line longer and no row taller. */
function Weighted({ strong, children }: { strong: boolean; children: string }) {
  return (
    <span data-room={children} className="grid min-w-0 *:col-start-1 *:row-start-1 before:invisible before:col-start-1 before:row-start-1 before:font-semibold before:content-[attr(data-room)]">
      <span className={cn(strong && 'font-semibold')}>{children}</span>
    </span>
  );
}
