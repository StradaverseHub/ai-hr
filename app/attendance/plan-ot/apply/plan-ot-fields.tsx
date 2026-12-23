'use client';

import {exactOvertimeMinutesText,overtimeCapAssessment,type OvertimeRecordSummary} from '@/lib/overtime-records';

import { formatMinutesToHM, plannedOvertimeMinutes } from '@/lib/overtime-duration';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Field, inputCls } from '@/components/ui';

/** Live display from strict planned HH:mm values; submit integer minutes, never formatted text.
 * Earlier ends wrap to the following day. The server derives the same figure when JavaScript is off. */
const fmtHours = formatMinutesToHM;

export function PlanOtFields({
  dateField,
  committed,
  capMinutes,
  plannedStartPrefill,
  plannedStartAsked,
  plannedEndAsked,
}: {
  /** The date field (./apply-form.tsx), first in the same row as the times it belongs to (9f7e15ef). */
  dateField: ReactNode;
  /** OT already recorded + already approved-but-not-yet-counted in this date's month, in minutes. */
  committed:OvertimeRecordSummary;
  /** The statutory monthly ceiling in minutes (104 hours). */
  capMinutes: number;
  /**
   * ce5ded11 — the scheduled finishing time of the selected day (HH:MM), or '' where the day has none.
   * On an ordinary working day overtime starts when the shift ends, so the box opens filled in; on a rest
   * day, a public holiday or an off day there is no finishing time to start from and it opens empty.
   */
  plannedStartPrefill: string;
  /** AI v2 W2 — the window a chat card asked for (HH:MM), opened by its Edit button. Treated as the person's own
   *  choice, so the shift-end note does not claim it; they still change and submit it here. */
  plannedStartAsked?: string;
  plannedEndAsked?: string;
}) {
  const t = useTranslations('me'),tr=useTranslations('attendance.overtimeRecords');
  // NULL means "the employee has not touched this box", which is not the same as "they emptied it". Only
  // an untouched box follows the prefill, so picking a different date moves the suggested start with it
  // while a time somebody actually chose is never overwritten behind their back.
  const [start, setStart] = useState<string | null>(plannedStartAsked ?? null);
  const [end, setEnd] = useState(plannedEndAsked ?? '');
  const startValue = start ?? plannedStartPrefill;

  // Integer minutes from the shared planned-window validator. Earlier end times wrap overnight;
  // an equal or malformed pair has no duration and cannot be submitted.
  const derivedMinutes = useMemo(() => plannedOvertimeMinutes(startValue, end), [startValue, end]);
  const otMinutes = derivedMinutes ?? 0;

  const assessment=overtimeCapAssessment(committed,derivedMinutes,capMinutes);
  const overCap=otMinutes>0&&assessment.overCap===true;

  return (
    <div className="space-y-2">
      {/* 9f7e15ef — one row: date, start, end, hours. The columns are fixed, so a longer duration moves nothing. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[10rem_10rem_10rem_minmax(0,1fr)]">
        {dateField}
        <Field label={t('plannedStartLabel')}>
          <input
            type="time"
            name="plannedStart"
            value={startValue}
            onChange={(e) => setStart(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label={t('plannedEndLabel')}>
          <input
            type="time"
            name="plannedEnd"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            className={inputCls}
          />
        </Field>

        {/* c7c69a18 — "Overtime duration", on a key of this screen's own. me.otHoursLabel ("Overtime hours")
            is RETIRED IN PLACE in all six catalogues rather than reworded, so nothing that resolves it later
            silently acquires this screen's wording. (The approved plan's build note says the approvals queue
            shares this key; it does not — app/approvals/page.tsx opens getTranslations('approvals') and reads
            approvals.otHoursLabel, whose value is "OT". The correction is in the round's report.) */}
        <Field label={t('otDurationLabel')}>
          <div className="flex min-h-9 flex-wrap items-baseline gap-x-2">
            <span className="min-w-16 text-lg font-semibold tabular-nums">{derivedMinutes == null ? '—' : fmtHours(derivedMinutes)}</span>
            <span className="text-[11px] text-muted-foreground">{t('otComputedHoursHelp')}</span>
          </div>
        </Field>
      </div>
      {/* The single figure the engine reads. Derived here so the employee and the record cannot disagree
          about how many hours the window they typed is worth. Blank when the window yields nothing, which
          is the signal myRequestOvertime derives from the window itself (see the header). */}
      <input type="hidden" name="otMinutes" value={derivedMinutes ?? ''} />

      {/* ONE PLACE FOR WHAT THE TIMES SAY, always there (9f7e15ef: the form holds still). It carries the limit
          warning, else that the limit cannot be assessed, else where the start time came from; the fields below
          never move when it changes.
          WARNS, DOES NOT BLOCK. A genuine month-end can legitimately cross the ceiling, and the approver is the
          right person to weigh that, not a form. */}
      <div role="status" data-time-note className="flex min-h-20 items-start text-[11px] sm:min-h-14 lg:min-h-10">
        {overCap ? (
          <p className="rounded-md bg-amber-50 px-2 py-1 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <span className="block font-medium">{t('otCapHeading')}</span>
            {tr('capWarningExact',{requested:String(otMinutes),total:assessment.projected?exactOvertimeMinutesText(assessment.projected):tr('unavailable')})}
          </p>
        ) : !assessment.known ? (
          <p className="text-amber-800 dark:text-amber-200">{tr('capUnknown')}</p>
        ) : start == null && plannedStartPrefill !== '' ? (
          <p className="text-primary">{t('otStartFromShiftEnd')}</p>
        ) : null}
      </div>
    </div>
  );
}
