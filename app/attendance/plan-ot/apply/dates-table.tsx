'use client';

import { useState, useSyncExternalStore } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';
import { dayReferenceText, dayUsedText } from '@/lib/day-type-text';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import type { OvertimeApplicationDateInput } from '@/lib/overtime-application';
import { useApplyDates, type ApplyDateItem } from './apply-dates';
import { useApplyRange } from './apply-form';
import { TimeInput } from './plan-ot-fields';

/**
 * Board 9f7e15ef, stage 2 — every date of the range with its shift, day type, planned time and check, before anything is sent.
 *
 * THE FORM HOLDS STILL. Ticking a date, opening its times and reading another check change words inside places that are always
 * there: each cell keeps its lines, the time boxes take the place of the time they replace, and a date that cannot be applied
 * for is greyed, never removed. On a phone (and in a narrow column) a date is one block instead of one line of the table.
 *
 * What is sent is one field with the ticked dates (`dates`). It is there only once the page runs, so a form posted without
 * JavaScript is the single application it always was (app/me/actions.ts myRequestOvertime).
 */
const KIND_LABEL = { workday: 'otCalWorkingDay', rest_day: 'otCalRestDay', holiday: 'otCalPublicHoliday', off_day: 'otCalOffDay' } as const;
const BLOCK_NOTE = {
  overtimeWaiting: 'otRangeHasOvertime',
  requestWaiting: 'otRangeHasRequest',
  overtimeApproved: 'otRangeHasApproved',
  overtimeCounted: 'otRangeHasCounted',
  creditRequested: 'otRangeHasCreditRequest',
  creditGiven: 'otRangeHasCredit',
  attendanceClosed: 'otRangeAttendanceClosed',
  notEmployed: 'otRangeNoEmployer',
  notClaimable: 'otRangeNotClaimable',
  leaveOnly: 'otRangeLeaveOnly',
} as const;
/** The same, said to somebody who files for the employee: these two sentences are about the reader. */
const BLOCK_NOTE_BEHALF: Partial<Record<string, 'otRangeNotClaimableBehalf' | 'otRangeLeaveOnlyBehalf'>> = { notClaimable: 'otRangeNotClaimableBehalf', leaveOnly: 'otRangeLeaveOnlyBehalf' };

const AREAS = "[grid-template-areas:'tick_date_pill'_'tick_day_day'_'tick_shift_shift'_'tick_time_time'_'tick_note_note'] gap-y-1 @3xl:[grid-template-areas:'tick_date_shift_time_check'_'tick_day_shift_time_check'] @3xl:grid-rows-[auto_1fr] @3xl:gap-y-0 @5xl:[grid-template-areas:'tick_date_day_shift_time_check'] @5xl:grid-rows-none";
const COLUMNS = 'grid-cols-[1.5rem_minmax(0,1fr)_7.5rem] @3xl:grid-cols-[1.5rem_8.5rem_minmax(0,1fr)_14.5rem_minmax(0,1.4fr)] @5xl:grid-cols-[1.5rem_8.5rem_9rem_minmax(0,1fr)_14.5rem_minmax(0,1.4fr)]';

const TOUCH = 'max-sm:h-11 pointer-coarse:h-11';

const never = () => () => {};
/** False in the server's HTML and until the page runs. */
const useHydrated = () => useSyncExternalStore(never, () => true, () => false);

/** `onBehalf`: somebody else files the application, so a sentence about the employee does not say "you". */
export function OvertimeDatesTable({ onBehalf = false }: { onBehalf?: boolean }) {
  const t = useTranslations('me');
  const { items, ticked } = useApplyDates();
  const { loading } = useApplyRange();
  const hydrated = useHydrated();
  const dates: OvertimeApplicationDateInput[] = ticked.map(({ row, window }) => ({ date: row.date, start: window.start, end: window.end, seen: row.seen }));
  const heading = 'hidden px-0 py-2 text-[11px] font-medium text-muted-foreground @3xl:block';
  return (
    <div className={`@container transition-opacity ${loading ? 'opacity-50' : ''}`} aria-busy={loading} data-overtime-dates={items.length}>
      {hydrated && <input type="hidden" name="dates" value={JSON.stringify(dates)} />}
      <div role="table" aria-label={t('otRangeTable')} className="rounded-md border border-border">
        <div role="row" className={`hidden gap-x-3 rounded-t-md bg-muted/50 px-3 @3xl:grid ${COLUMNS}`}>
          <span role="columnheader" className={heading}><span className="sr-only">{t('otRangeTick')}</span></span>
          <span role="columnheader" className={heading}>{t('otRecColDate')}</span>
          <span role="columnheader" className="hidden py-2 text-[11px] font-medium text-muted-foreground @5xl:block">{t('otRangeDay')}</span>
          <span role="columnheader" className={heading}>{t('otCalShift')}</span>
          <span role="columnheader" className={heading}>{t('otPlannedTimeColumn')}</span>
          <span role="columnheader" className={heading}>{t('otRangeCheck')}</span>
        </div>
        {items.map((item) => <DateRow key={item.row.date} item={item} onBehalf={onBehalf} />)}
      </div>
      {items.some(({ row }) => row.payrollClosed) && <p className="mt-1.5 text-[11px] text-muted-foreground">{t('otRangePayrollHelp')}</p>}
    </div>
  );
}

function DateRow({ item, onBehalf }: { item: ApplyDateItem; onBehalf: boolean }) {
  const t = useTranslations('me'), tDay = useTranslations('dayType'), locale = useLocale();
  const { oneDate, toggle, edit } = useApplyDates();
  const [open, setOpen] = useState(false);
  const { row, ticked, selectable, window, minutes, edited, endsNextDay } = item;
  const date = formatDmy(row.date);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${row.date}T00:00:00Z`));
  // Times of its own that are not a window stay open: the date cannot be sent before they are right.
  const wrong = ticked && edited && minutes === null;
  const editing = ticked && !oneDate && (open || wrong);
  const kind = row.dayUse ? dayUsedText(tDay, row.dayUse.used) : row.kind ? t(KIND_LABEL[row.kind]) : '—';
  // Facts of the day itself: the same words whether or not the date is ticked.
  const facts = [row.onLeave ? t('otRangeOnLeave') : null, row.payrollClosed ? t('otRangePayrollClosed') : null].filter(Boolean).join(' · ');
  const shiftName = row.shiftCode ?? row.shiftName, shiftTimes = row.shiftStart && row.shiftEnd ? `${row.shiftStart} – ${row.shiftEnd}` : '';
  const { state, text } = verdict(item, t, onBehalf);
  return (
    <div
      role="row"
      data-date-row={row.date}
      data-check={state}
      className={`grid gap-x-3 border-t border-border px-3 py-2.5 text-xs first:border-t-0 ${COLUMNS} ${AREAS} ${selectable ? '' : 'bg-muted/30 text-muted-foreground'}`}
    >
      {/* The whole height of the row ticks the date: a finger does not have to hit the box itself. */}
      <span role="cell" className="[grid-area:tick]">
        <label className={`block h-full ${selectable && !oneDate ? 'cursor-pointer' : ''}`}>
          <input
            type="checkbox"
            checked={ticked}
            disabled={!selectable || oneDate}
            onChange={() => toggle(item)}
            aria-label={t('otRangeTickOf', { date })}
            className="mt-0.5 block size-4 cursor-pointer rounded border-border accent-primary disabled:cursor-default"
          />
        </label>
      </span>
      <span role="cell" className="whitespace-nowrap font-medium leading-5 tabular-nums [grid-area:date]">{`${weekday}, ${date}`}</span>
      {/* One line each, whatever the day is: a day that becomes another one keeps the height of its row. */}
      <span role="cell" className="min-w-0 leading-4 [grid-area:day]" title={[kind, row.dayUse && dayReferenceText(tDay, row.dayUse, row.shiftCode), facts].filter(Boolean).join(' · ')}>
        <span className="block truncate">{kind}</span>
        <span className="block h-4 truncate text-[11px] text-amber-800 dark:text-amber-200">{facts}</span>
      </span>
      <span role="cell" className="flex h-4 min-w-0 gap-2 leading-4 tabular-nums [grid-area:shift] @3xl:block @3xl:h-auto" title={row.shiftName ?? undefined}>
        <span className="block truncate">{shiftName ?? (shiftTimes ? '' : '—')}</span>
        <span className="block shrink-0 whitespace-nowrap">{shiftTimes}</span>
      </span>
      {/* On a phone and under a finger every control is 44 px high (app/globals.css), so both lines are. */}
      <span role="cell" className="[grid-area:time]" data-date-time>
        <span className={`flex h-9 items-center gap-2 ${TOUCH}`}>
          {editing ? (
            <>
              <TimeInput
                value={window.start}
                aria-label={t('otRangeStartOf', { date })}
                onChange={(e) => edit(row.date, { start: e.target.value, end: window.end })}
                className={`${inputCls} h-9 min-w-0 max-w-36 flex-1 px-2 text-xs`}
              />
              <TimeInput
                value={window.end}
                aria-label={t('otRangeEndOf', { date })}
                onChange={(e) => edit(row.date, { start: window.start, end: e.target.value })}
                className={`${inputCls} h-9 min-w-0 max-w-36 flex-1 px-2 text-xs`}
                problem={wrong ? t('otRangeTimesNeeded', { date }) : ''}
              />
            </>
          ) : (
            <span className="text-sm font-medium tabular-nums">{ticked ? `${window.start || '--:--'} – ${window.end || '--:--'}` : '—'}</span>
          )}
        </span>
        <span className={`flex h-6 items-center gap-2 text-[11px] text-muted-foreground ${TOUCH}`}>
          {ticked && (
            <>
              <span className="tabular-nums">{[minutes === null ? null : formatMinutesToHM(minutes), endsNextDay ? t('otRangeNextDay') : null].filter(Boolean).join(' · ')}</span>
              {!oneDate && (
                <button type="button" className="min-h-6 font-medium text-primary underline-offset-2 hover:underline" aria-label={t(editing ? 'otRangeDoneOf' : 'otRangeEditOf', { date })} onClick={() => setOpen(!editing)}>
                  {t(editing ? 'otRangeDone' : 'otRangeEdit')}
                </button>
              )}
              {edited && (
                <button type="button" className="min-h-6 underline-offset-2 hover:underline" onClick={() => { edit(row.date, null); setOpen(false); }}>
                  {t('otRangeResetTimes')}
                </button>
              )}
            </>
          )}
        </span>
      </span>
      <span role="cell" className="contents @3xl:block @3xl:[grid-area:check]">
        <span className="h-5 min-w-0 justify-self-end text-right [grid-area:pill] @3xl:block @3xl:text-left"><CheckPill state={state} label={t(PILL_LABEL[state])} /></span>
        <span className="block min-h-12 [grid-area:note] leading-4 text-muted-foreground @3xl:mt-1 @5xl:min-h-8" data-date-note>{text}</span>
      </span>
    </div>
  );
}

type State = 'canApply' | 'notSelected' | 'notIncluded' | 'notClaimable' | 'changed';
const PILL_LABEL = { canApply: 'otRangeCanApply', notSelected: 'otRangeNotSelected', notIncluded: 'otRangeNotIncluded', notClaimable: 'otRangeNotClaimablePill', changed: 'otRangeChanged' } as const;
const PILL_TONE = {
  canApply: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200',
  notSelected: 'bg-muted text-muted-foreground',
  notIncluded: 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200',
  notClaimable: 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200',
  changed: 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200',
} as const;
function CheckPill({ state, label }: { state: State; label: string }) {
  return <span className={`inline-block max-w-full truncate rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${PILL_TONE[state]}`} data-date-pill>{label}</span>;
}

/** One sentence per date, the one that matters most first: what changed, why it cannot be applied for, what it runs into. */
function verdict({ row, selectable, ticked, changed, followsShift, overlap }: ApplyDateItem, t: ReturnType<typeof useTranslations<'me'>>, onBehalf: boolean): { state: State; text: string } {
  const { check } = row;
  if (check.state === 'blocked' && !selectable) {
    const text = check.reason === 'tooLate' ? t('otRecTooLateHelp', { date: row.backdate ? formatDmy(row.backdate.earliestDate) : '—' }) : t((onBehalf && BLOCK_NOTE_BEHALF[check.reason]) || BLOCK_NOTE[check.reason]);
    return { state: changed ? 'changed' : check.reason === 'notClaimable' || check.reason === 'leaveOnly' ? 'notClaimable' : 'notIncluded', text };
  }
  if (changed) return { state: 'changed', text: t('otRangeDayChanged') };
  if (!ticked) return { state: 'notSelected', text: t(check.state === 'optional' ? 'otRangeTickIfWork' : 'otRangeTickToInclude') };
  if (check.state === 'blocked') return { state: 'canApply', text: t('otRangeAnotherPlan') };
  if (overlap) return { state: 'canApply', text: t(overlap === 'nextShift' ? 'otRangeIntoShift' : 'otRangeIntoPlan') };
  return { state: 'canApply', text: followsShift ? t('otRangeFollowsShift') : '' };
}
