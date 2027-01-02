'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Check, TriangleAlert } from 'lucide-react';
import { inputCls } from '@/components/ui';
import { formatDayInput, normalizeDayFieldOnBlur } from '@/lib/day-format';
import { durationsForMinimum, LEAVE_MINIMUM_ROWS, leaveMinimumRowOf, type LeaveMinimumRow } from '@/lib/leave-durations';
import { cn } from '@/lib/utils';
import { ChoiceRow, DependentSettings, SETTING_CLS, SETTING_FIELDS_CLS, SettingField, TICK_CLS, TICK_ROW_CLS, useDrawnAfresh, useStoredChoice, Weighted } from './dependent-settings';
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
  /** d5444f97 — a No Balance leave type whose days are paid: only the yearly maximum can stop an employee. */
  paidWithoutBalance: boolean;
  /** a57a182b — whether an approved application replaces approved Annual Leave on the same dates; null for a leave type that
   *  cannot, which does not show the box. */
  replacesAnnualLeave: boolean | null;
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
 * each other, so they are saved together).
 *
 * The minimum also decides which durations employees can choose. The table says which, and marks the row of the minimum as it
 * is typed: only the mark moves. `minDaysDurations=1` tells the server that the page said so; a page from before this card
 * posts its minimum without it and is refused (app/admin/actions.ts).
 *
 * acf8325b — each maximum is a choice, Unlimited or Limited, and Limited shows the maximum with what it counts. The message for a
 * short application is there while a minimum is filled in. What the card posts did not change: Unlimited posts the maximum blank,
 * which clears it with its unit or period, and a hidden message is not posted, so it stays as saved. New is that a maximum left
 * empty under Limited is asked for, so nobody saves "no limit" without choosing it.
 *
 * d5444f97 — a paid leave type with No Balance and no yearly maximum says that nothing limits it. It stops nobody: HR may want it so.
 *
 * a57a182b — "Replace approved Annual Leave on the same dates" has a marker of its own, `replacesAnnual=1`, and is not drawn on a
 * leave type that cannot have it.
 */
export function ApplicationLimitsForm({ id, name, limits, emergency, action }: { id: string; name: string; limits: ApplicationLimits; emergency: boolean; action: Action }) {
  const t = useTranslations('admin.leave');
  const tRules = useTranslations('admin.leaveConfigTypes.step1Rules');
  const ids = useId();
  const stored = formatDayInput(limits.minDaysPerApplication);
  const [minimum, setMinimum, followed] = useStoredChoice<string>(stored);
  // A figure that cannot be read yet ("1.") is not a blank field, although it reads as one.
  const [unreadable, setUnreadable] = useState(false);
  const hasMinimum = unreadable || minimum.trim() !== '';
  const messageDrawn = useDrawnAfresh(JSON.stringify([stored, limits.minDaysMessage]), hasMinimum);
  const consecutive = useMaximum(`${ids}-consecutive`, limits.maxConsecutiveDays, limits.maxConsecutiveUnit);
  const yearly = useMaximum(`${ids}-year`, limits.maxDaysPerLeaveYear, limits.maxDaysPeriod);

  const durationList = (row: LeaveMinimumRow) => tRules(`choice.${row}`);
  const kept = limits.keptDurations;
  // A leave type that kept its durations is on no row of the table until another minimum is typed.
  const typedSame = minimum.trim() === '' ? limits.minDaysPerApplication == null : Number(minimum) === limits.minDaysPerApplication;
  const row = kept && typedSame ? null : rowOfTyped(minimum);

  return (
    // `relative`: it holds the hidden caption and status line, which would otherwise lengthen the page around the scrolling form.
    // From `lg` the limits stand over the left column of the sections below, and the table beside them.
    <TabCardForm
      kind="type"
      action={action}
      check={(changed) => {
        if (!changed) return null;
        const missing = [consecutive, yearly].filter((maximum) => maximum.missing());
        for (const maximum of missing) maximum.ask();
        return missing[0]?.fieldId ?? null;
      }}
      className="relative grid gap-x-8 gap-y-4 rounded-lg [overflow-wrap:anywhere] lg:grid-cols-2 lg:items-start"
    >
      <input type="hidden" name="id" value={id} />
      {/* preserve the name — this form does not edit it */}
      <input type="hidden" name="name" value={name} />
      {/* markers: this form touches the minimum (and the durations it decides), the maximum in one go, and the yearly maximum */}
      <input type="hidden" name="minDays" value="1" />
      <input type="hidden" name="minDaysDurations" value="1" />
      <input type="hidden" name="maxConsecutive" value="1" />
      <input type="hidden" name="applicationLimits" value="1" />
      <div className="min-w-0 space-y-4">
        <div data-testid="limit-minimum" className={SETTING_CLS}>
          <SettingField id={`${ids}-min`} label={tRules('minDaysLabel')} more={[tRules('minDaysHelp'), tRules('minDaysMore')]}>
            <input
              key={followed}
              id={`${ids}-min`}
              name="minDaysPerApplication"
              type="number"
              min="0.5"
              step="0.5"
              defaultValue={stored}
              placeholder={tRules('minDaysPlaceholder')}
              aria-describedby={`${ids}-min-help ${ids}-choice`}
              aria-controls={emergency ? undefined : `${ids}-message-settings`}
              onChange={(e) => {
                setMinimum(e.currentTarget.value);
                setUnreadable(e.currentTarget.validity.badInput);
              }}
              onBlur={normalizeDayFieldOnBlur}
              className={cn(inputCls, 'max-w-56')}
            />
          </SettingField>
          <p id={`${ids}-min-help`} className="sr-only">{tRules('minDaysHelp')}</p>
          {emergency ? (
            <p data-testid="minimum-emergency" className="text-xs text-muted-foreground">{tRules('minDaysEmergency')}</p>
          ) : (
            <DependentSettings key={messageDrawn} id={`${ids}-message-settings`} shown={hasMinimum} labelledBy={`${ids}-message-title`}>
              <div className="space-y-1">
                <TitleWithNote id={`${ids}-message-title`} title={tRules('minDaysMessageLabel')} more={[tRules('minDaysMessageHelp')]} htmlFor={`${ids}-message`} />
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
            </DependentSettings>
          )}
        </div>

        <MaximumSetting
          testId="limit-consecutive"
          name="maxConsecutiveDays"
          state={consecutive}
          title={t('conditionStep.maxConsecutiveLabel')}
          more={[t('conditionStep.maxConsecutiveHelp')]}
          label={t('conditionStep.maxConsecutiveMaxLabel')}
          countedLabel={t('conditionStep.maxConsecutiveUnitLabel')}
        >
          <select id={consecutive.countedId} name="maxConsecutiveUnit" defaultValue={limits.maxConsecutiveUnit ?? 'calendar_days'} className={inputCls}>
            <option value="calendar_days">{t('conditionStep.maxConsecutiveUnitCalendar')}</option>
            <option value="working_days">{t('conditionStep.maxConsecutiveUnitWorking')}</option>
          </select>
        </MaximumSetting>
        <MaximumSetting
          testId="limit-year"
          name="maxDaysPerLeaveYear"
          state={yearly}
          title={t('conditionStep.applicationLimitYearLabel')}
          more={[t('conditionStep.applicationLimitHelp'), t('conditionStep.applicationLimitPeriodHelp')]}
          label={t('conditionStep.applicationLimitMaxLabel')}
          countedLabel={t('conditionStep.applicationLimitPeriodLabel')}
          unlimitedNote={limits.paidWithoutBalance ? t('conditionStep.applicationLimitPaidNoBalance') : undefined}
        >
          <select id={yearly.countedId} name="maxDaysPeriod" defaultValue={limits.maxDaysPeriod ?? 'leave_year'} className={inputCls}>
            <option value="leave_year">{t('conditionStep.applicationLimitPeriodLeaveYear')}</option>
            <option value="calendar_year">{t('conditionStep.applicationLimitPeriodCalendarYear')}</option>
            <option value="employment">{t('conditionStep.applicationLimitPeriodEmployment')}</option>
          </select>
        </MaximumSetting>
      </div>

      <div className="min-w-0 space-y-4">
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
          className="w-full table-fixed border-collapse text-sm max-sm:[&_:is(th,td)]:px-2!"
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
        {limits.replacesAnnualLeave === null ? null : (
          <div data-testid="replaces-annual-leave" className="space-y-1 border-t border-border pt-4">
            <input type="hidden" name="replacesAnnual" value="1" />
            <label className={TICK_ROW_CLS}>
              <input type="checkbox" name="replacesAnnualLeave" defaultChecked={limits.replacesAnnualLeave} aria-describedby={`${ids}-replaces-help`} className={TICK_CLS} />
              {tRules('replacesAnnualLabel')}
            </label>
            <p id={`${ids}-replaces-help`} className="pl-6 text-xs text-muted-foreground">{tRules('replacesAnnualHelp')}</p>
          </div>
        )}
      </div>
    </TabCardForm>
  );
}

/** One maximum on the screen: whether it is limited, and whether Save has asked for the missing figure. */
function useMaximum(id: string, stored: number | null, storedCounted: string | null) {
  const [limited, setLimited] = useStoredChoice<boolean>(stored != null);
  const [asked, setAsked] = useState(false);
  const fieldId = `${id}-maximum`;
  return {
    id,
    fieldId,
    countedId: `${id}-counted`,
    stored,
    limited,
    asked,
    drawn: useDrawnAfresh(JSON.stringify([stored, storedCounted]), limited),
    choose: (next: boolean) => {
      setLimited(next);
      setAsked(false);
    },
    typed: () => setAsked(false),
    ask: () => setAsked(true),
    /** Limited, and nothing filled in. A figure that is out of range is the browser's own check, as in every other card. */
    missing: () => {
      const field = document.getElementById(fieldId) as HTMLInputElement | null;
      return limited && field !== null && field.value.trim() === '' && !field.validity.badInput;
    },
  };
}

function MaximumSetting({
  testId,
  name,
  state,
  title,
  more,
  label,
  countedLabel,
  unlimitedNote,
  children,
}: {
  testId: string;
  /** What the maximum is posted as. */
  name: string;
  state: ReturnType<typeof useMaximum>;
  title: string;
  more: LongHelp;
  label: string;
  countedLabel: string;
  /** What Unlimited means for this leave type, where HR should know it. */
  unlimitedNote?: string;
  /** The list of what the maximum counts: its unit, or its period. */
  children: ReactNode;
}) {
  const t = useTranslations('admin.leave.conditionStep');
  const { id, fieldId, limited, asked } = state;
  return (
    <div data-testid={testId} className={SETTING_CLS}>
      <TitleWithNote id={`${id}-title`} title={title} more={more} />
      <ChoiceRow
        labelledBy={`${id}-title`}
        value={limited ? 'limited' : 'unlimited'}
        options={[
          { value: 'unlimited', label: t('limitUnlimited') },
          { value: 'limited', label: t('limitLimited') },
        ]}
        opens={{ by: 'limited', id: `${id}-settings` }}
        onChoose={(choice) => state.choose(choice === 'limited')}
      />
      {/* Unlimited is the maximum posted blank: the server clears it, with its unit or period. */}
      {limited ? null : <input type="hidden" name={name} value="" />}
      <DependentSettings key={state.drawn} id={`${id}-settings`} shown={limited} labelledBy={`${id}-title`}>
        <div className="space-y-1">
          <div className={SETTING_FIELDS_CLS}>
            <SettingField id={fieldId} label={label}>
              <input
                id={fieldId}
                name={name}
                type="number"
                min="0.5"
                step="0.5"
                defaultValue={formatDayInput(state.stored)}
                aria-required
                aria-invalid={asked || undefined}
                aria-describedby={asked ? `${id}-problem` : undefined}
                onChange={state.typed}
                onBlur={normalizeDayFieldOnBlur}
                className={cn(inputCls, asked && 'border-destructive')}
              />
            </SettingField>
            <SettingField id={state.countedId} label={countedLabel}>
              <span className={LIST_ROOM_CLS}>{children}</span>
            </SettingField>
          </div>
          {/* Its place is kept, so asking moves nothing. */}
          <p
            id={`${id}-problem`}
            role={asked ? 'alert' : undefined}
            aria-hidden={asked ? undefined : true}
            className={cn('text-xs font-medium text-destructive', !asked && 'invisible')}
          >
            {t('limitMissing', { unlimited: t('limitUnlimited') })}
          </p>
        </div>
      </DependentSettings>
      {/* Its place is kept under Limited, so only the maximum's own fold moves the page. */}
      {unlimitedNote ? (
        <p
          data-testid={`${testId}-note`}
          aria-hidden={limited || undefined}
          className={cn('flex items-start gap-1.5 text-xs text-foreground', limited && 'invisible')}
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-500" />
          {unlimitedNote}
        </p>
      ) : null}
    </div>
  );
}
