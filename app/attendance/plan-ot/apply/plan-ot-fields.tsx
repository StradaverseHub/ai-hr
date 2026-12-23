'use client';

import {exactOvertimeMinutesText,overtimeCapAssessment} from '@/lib/overtime-records';

import { formatMinutesToHM, plannedOvertimeMinutes } from '@/lib/overtime-duration';
import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Field, inputCls } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';
import { minutesInMonth, useApplyDates } from './apply-dates';
import { useApplyRange } from './apply-form';

/** Live display from strict planned HH:mm values; submit integer minutes, never formatted text.
 * Earlier ends wrap to the following day. The server derives the same figure when JavaScript is off. */
const fmtHours = formatMinutesToHM;

/** A time box that can say why it stops Submit, in the browser's own bubble. */
export function TimeInput({ problem = '', ...props }: ComponentProps<'input'> & { problem?: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.setCustomValidity(problem);
  }, [problem]);
  return <input ref={input} type="time" {...props} />;
}

/**
 * One row above the table (9f7e15ef): the dates, the times and what they come to. With one date it is the form of stage 1.
 *
 * ce5ded11 — Start Time opens on the finishing time of the shift, on a working day; on a rest day, a public holiday or an off
 * day there is no finishing time to start from and it opens empty. Only an untouched box follows the shift, so a time
 * somebody chose is never overwritten behind their back.
 */
export function PlanOtFields({ dateField, dateToField }: {
  /** The two date fields (./apply-form.tsx), first in the same row as the times they belong to. */
  dateField: ReactNode;
  dateToField: ReactNode;
}) {
  const t = useTranslations('me'),tr=useTranslations('attendance.overtimeRecords');
  const { oneDate, ticked, months, typedStart, start, end, setStart, setEnd } = useApplyDates();
  const { problem } = useApplyRange();

  // Integer minutes from the shared planned-window validator. Earlier end times wrap overnight;
  // an equal or malformed pair has no duration and cannot be submitted.
  const derivedMinutes = plannedOvertimeMinutes(start, end);
  const total = ticked.reduce((sum, item) => sum + (item.minutes ?? 0), 0);

  // One limit per month: the ticked dates of a range can lie in two. Judged together, never date by date.
  const limits = months.map((month) => {
    const minutes = oneDate ? (derivedMinutes ?? 0) : minutesInMonth(ticked, month.month);
    return { ...month, minutes, assessment: overtimeCapAssessment(month.committed, minutes, month.capMinutes) };
  });
  const over = limits.filter((limit) => limit.minutes > 0 && limit.assessment.overCap === true);
  const unknown = limits.some((limit) => !limit.assessment.known);

  // The first ticked date that has no usable times and takes them from here. A date with times of its own says it itself, and
  // one date alone is answered by Submit, as before.
  const missing = ticked.find((item) => item.minutes === null && !item.edited);
  const needed = missing && !oneDate ? t('otRangeTimesNeeded', { date: formatDmy(missing.row.date) }) : '';

  return (
    <div className="space-y-2">
      {/* The columns are fixed, so a longer duration or a larger number of dates moves nothing. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-[10rem_10rem_9rem_9rem_minmax(0,1fr)_minmax(0,1fr)]">
        {dateField}
        {dateToField}
        <Field label={t('plannedStartLabel')}>
          <TimeInput
            name="plannedStart"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            className={inputCls}
            problem={needed && missing!.window.start === '' ? needed : ''}
          />
        </Field>
        <Field label={t('plannedEndLabel')}>
          <TimeInput
            name="plannedEnd"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            className={inputCls}
            problem={needed && missing!.window.start !== '' ? needed : ''}
          />
        </Field>

        {/* c7c69a18 — "Overtime duration", on a key of this screen's own. me.otHoursLabel ("Overtime hours")
            is RETIRED IN PLACE in all six catalogues rather than reworded, so nothing that resolves it later
            silently acquires this screen's wording. (The approved plan's build note says the approvals queue
            shares this key; it does not — app/approvals/page.tsx opens getTranslations('approvals') and reads
            approvals.otHoursLabel, whose value is "OT". The correction is in the round's report.) */}
        <Field label={t('otDurationLabel')}>
          <div>
            <span className="block h-7 text-lg font-semibold tabular-nums">{derivedMinutes == null ? '—' : fmtHours(derivedMinutes)}</span>
            {/* Both sentences hold the place, so the line below stays when one date becomes several, however long a language is. */}
            <span className="grid min-h-8 text-[11px] leading-4 text-muted-foreground">
              <span className={`[grid-area:1/1] ${oneDate ? '' : 'invisible'}`} aria-hidden={!oneDate}>{t('otComputedHoursHelp')}</span>
              <span className={`[grid-area:1/1] ${oneDate ? 'invisible' : ''}`} aria-hidden={oneDate}>{t('otRangePerDay')}</span>
            </span>
          </div>
        </Field>
        <Field label={t('otRangePeriod')}>
          <div aria-live="polite" data-apply-count={ticked.length}>
            <span className="block h-7 text-sm font-semibold leading-7 tabular-nums">{t('otRangeSelected', { count: ticked.length })}</span>
            <span className="block min-h-8 text-[11px] leading-4 tabular-nums text-muted-foreground">{total > 0 ? t('otRangeTotal', { hours: fmtHours(total) }) : ''}</span>
          </div>
        </Field>
      </div>
      {/* The single figure the engine reads. Derived here so the employee and the record cannot disagree
          about how many hours the window they typed is worth. Blank when the window yields nothing, which
          is the signal myRequestOvertime derives from the window itself (see the header). */}
      <input type="hidden" name="otMinutes" value={derivedMinutes ?? ''} />

      {/* ONE PLACE FOR WHAT THE DATES AND TIMES SAY, always there and always as high (9f7e15ef: the form holds still). It carries a
          range the form does not take, else the limit warning, else that the limit cannot be assessed, else where the start time
          came from; the fields below never move when it changes.
          WARNS, DOES NOT BLOCK. A genuine month-end can legitimately cross the ceiling, and the approver is the
          right person to weigh that, not a form. */}
      <div role="status" data-time-note className="h-34 overflow-y-auto text-[11px] leading-4 sm:h-24 xl:h-14">
        {problem ? (
          <p className="font-medium text-destructive">{problem}</p>
        ) : over.length > 0 ? (
          <p className="rounded-md bg-amber-50 px-2 py-1 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <span className="block font-medium">{t(oneDate ? 'otCapHeading' : 'otRangeCapHeading')}</span>
            {over.map(({ month, label, minutes, assessment }) => {
              const sum = assessment.projected ? exactOvertimeMinutesText(assessment.projected) : tr('unavailable');
              return (
                <span key={month} className="block">
                  {oneDate ? tr('capWarningExact', { requested: String(minutes), total: sum }) : t('otRangeCapWarning', { month: label, requested: String(minutes), total: sum })}
                </span>
              );
            })}
          </p>
        ) : unknown ? (
          <p className="text-amber-800 dark:text-amber-200">{tr('capUnknown')}</p>
        ) : typedStart !== null && !oneDate ? (
          <p className="text-muted-foreground">
            {t('otRangeStartFixed')}{' '}
            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => setStart(null)}>{t('otRangeFollowShifts')}</button>
          </p>
        ) : typedStart == null && start !== '' ? (
          <p className="text-primary">{t(oneDate ? 'otStartFromShiftEnd' : 'otRangeStartHelp')}</p>
        ) : null}
      </div>
    </div>
  );
}
