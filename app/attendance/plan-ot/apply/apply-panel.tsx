import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { myRequestOvertime } from '@/app/me/actions';
import { AttendanceSubmissionRouteProgress } from '@/components/attendance-route-progress';
import { AttendanceSubmissionError } from '@/components/attendance-submission-form';
import { FormulaOvertimeDuration } from '@/components/formula-overtime-record';
import { Button, Card, Field, inputCls } from '@/components/ui';
import { isCalendarDate } from '@/lib/calendar-date';
import { dayReferenceText, dayUsedText } from '@/lib/day-type-text';
import { formatPayPeriodMonth } from '@/lib/hr-date';
import { overtimeApplicationDates } from '@/lib/overtime-application';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import { addDaysIso, monthOf } from '@/lib/roster-month';
import { SELF_OVERTIME_PATH, selfOvertimeReturnQuery } from '@/lib/self-overtime-window';
import {
  attendanceForEmploymentRange,
  attendanceSubmissionRouteOnBehalf,
  myOvertimePlans,
  otPlanCalendarMonth,
  overtimeApplicationPreview,
  ownAttendanceSubmissionRoute,
  type OtPlanCalendarDay,
} from '@/packs/attendance/service';
import { Pill, statusLabel } from '../../request-ui';
import { OvertimeMonthCard, overtimeMonthFigures } from '../month-card';
import { ApplyDatesProvider, ApplySubmitButton } from './apply-dates';
import { ApplyDateField, ApplyDateScope, ApplyDateToField, ApplyDayDetails, OvertimeApplyForm } from './apply-form';
import { ApplyClaimMessage } from './claim-message';
import { OvertimeDatesTable } from './dates-table';
import { PlanOtFields } from './plan-ot-fields';

/**
 * Board 9f7e15ef — Self Overtime > Apply overtime, as one panel with two addresses:
 *  · /attendance/plan-ot?apply=1&date= opens it inside the Self Overtime page, in the place of the list;
 *  · /attendance/plan-ot/apply keeps working for Request On Behalf, the chat card's Edit and bookmarks.
 * Both render this file, so there is one form.
 *
 * LIFTED FROM the Apply OT Plan screen (1e9145d4, ce5ded11, d1ac7134), not rebuilt: the same server action
 * (myRequestOvertime), the same core service (requestAttendanceCorrection) and the same approval route.
 *
 * WHAT CHANGED. The month calendar for choosing a date is gone; a date field replaces it (./apply-form.tsx), and the
 * month's totals are one line above. What the calendar and its day card said about the day stays, as a block with the
 * same rows for every date, so the fields under it do not move when the date changes.
 *
 * IT STILL OPENS ON TOMORROW and a PAST DATE IS STILL ACCEPTED: claiming overtime after the fact is the path that
 * already works and this form is its only home. A past date shows what was actually clocked beside the plan.
 *
 * ONE DATE OR SEVERAL (stage 2). `date` to `dateTo` is the range of one application, up to 14 dates; without `dateTo` it is one
 * date, and the form is the one of stage 1 with a one-line table. For several dates the block about the day itself gives way
 * to the table, which says the same of every date. The month line and the limit warning follow the months of the range.
 *
 * IMPORT DISCIPLINE: attendance services come from @/packs/attendance/service, never @/core/attendance —
 * test/attendance-pack-drift.test.ts is a shrink-only ratchet.
 */
export async function OvertimeApplyPanel({ session: s, employmentId, today, asked, hrefBeforeDate, cancelHref, returnQuery, behalfEmploymentId }: {
  session: SessionContext;
  employmentId: string;
  today: string;
  /** From the address. Only a real range of up to 14 dates and well-formed times are used. */
  asked: { date?: string; dateTo?: string; start?: string; end?: string };
  /** This form's own address up to and including `date=`, for the date field. */
  hrefBeforeDate: string;
  cancelHref: string;
  /** The view and range to come back to after submitting (lib/self-overtime-window.ts parses it again on the server). */
  returnQuery: string;
  /** 96a54ed2 — Request On Behalf: the chosen employee. The page has checked the caller; the action checks again. */
  behalfEmploymentId?: string;
}) {
  const t = await getTranslations('me');
  const tDay = await getTranslations('dayType');
  const locale = await getLocale();
  // TOMORROW, by plain arithmetic on the MYT day-key and never from Date.now(): an ISO timestamp plus a day names the
  // day after tomorrow for the eight hours between 00:00 and 08:00 MYT (bb4f2265).
  const date = asked.date && isCalendarDate(asked.date) ? asked.date : addDaysIso(today, 1);
  const dateTo = asked.dateTo && overtimeApplicationDates(date, asked.dateTo) ? asked.dateTo : date;
  const oneDate = dateTo === date;
  const isPast = date <= today;

  const [rows, calendar, figures, laterFigures, route, plansOnDate, actual] = await Promise.all([
    overtimeApplicationPreview(s, { employmentId, onBehalf: !!behalfEmploymentId, from: date, to: dateTo }),
    oneDate ? otPlanCalendarMonth(s, employmentId, monthOf(date)) : Promise.resolve([]),
    overtimeMonthFigures(s, employmentId, date),
    // A range of 14 dates lies in one month or in two.
    monthOf(dateTo) === monthOf(date) ? Promise.resolve(null) : overtimeMonthFigures(s, employmentId, dateTo),
    behalfEmploymentId ? attendanceSubmissionRouteOnBehalf(s, employmentId, 'self_overtime') : ownAttendanceSubmissionRoute(s, employmentId, 'self_overtime'),
    // What is already filed for this one date, whatever its status.
    oneDate ? myOvertimePlans(s, employmentId, { from: date, to: date }) : Promise.resolve([]),
    // "What you actually clocked", for one date and only when that date has happened.
    oneDate && isPast ? attendanceForEmploymentRange(s, employmentId, date, date) : Promise.resolve([]),
  ]);
  // The page and the action have named an employee this reader may apply for; anything else has no form.
  if (!rows) notFound();
  const shown = laterFigures ? [figures, laterFigures] : [figures];
  const months = shown.map(({ month, cap }) => ({ month, label: formatPayPeriodMonth(month, locale), committed: cap.total, capMinutes: cap.capMinutes }));
  // 237c31e6 — "Goes to" is the approval progress panel: every level and approver (name · Employee ID) before Submit,
  // or the native submission refusal with a warning on the level that cannot be resolved (Submit stays disabled).
  const approver = await AttendanceSubmissionRouteProgress({ route });

  const day: OtPlanCalendarDay | undefined = calendar.find((d) => d.date === date);
  const clocked = actual[0];
  const longDate = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));

  const KIND_LABEL = {
    workday: 'otCalWorkingDay',
    rest_day: 'otCalRestDay',
    holiday: 'otCalPublicHoliday',
    off_day: 'otCalOffDay',
  } as const;
  /**
   * WHERE THE ANSWER CAME FROM, in words. Five rungs, six sentences: the default shift's non-working day
   * splits into its OFF day and its REST day, which are paid differently and must not read the same. The
   * screen never says "no roster found" — `scheduleFor` always resolves to something, so that sentence
   * would be false; where nothing is rostered and there is no usual shift either, the company's standard
   * hours apply and the line says so.
   */
  const fromKey =
    day == null
      ? null
      : day.source === 'roster-shift'
        ? 'otCalFromRoster'
        : day.source === 'default-shift'
          ? 'otCalFromUsualShift'
          : day.source === 'roster-rest'
            ? 'otCalFromRosterRest'
            : day.source === 'default-shift-rest'
              ? day.kind === 'off_day'
                ? 'otCalFromUsualOff'
                : 'otCalFromUsualRest'
              : day.kind === 'holiday'
                ? 'otCalFromHoliday'
                : 'otCalFromPolicy';

  // AI v2 W2 — a chat card's Edit opens this form on its window (`start`, `end`, HH:MM). Only well-formed times seed it.
  const askedTime = (value: string | undefined) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : undefined;

  // An application already filed for the date is withdrawn or read on the Applications view, in a range that holds it.
  // The list is the reader's own, so it is not offered on behalf of someone else.
  const manage = new URLSearchParams(returnQuery);
  manage.set('view', 'applications');

  return (
    <>
      <OvertimeMonthCard figures={figures} today={today} line />

      <Card className="p-4" id="ot-apply">
        <div className="mb-3">
          <h2 className="text-sm font-semibold">{t('maApplyOvertime')}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('overtimeRequestHelp')}</p>
        </div>
        {/* React supplies the Server Action's POST and multipart encoding, including file uploads. */}
        <OvertimeApplyForm action={myRequestOvertime}>
          <ApplyDatesProvider rows={rows} months={months} startAsked={askedTime(asked.start)} endAsked={askedTime(asked.end)}>
          <ApplyDateScope date={date} dateTo={dateTo} hrefBeforeDate={hrefBeforeDate}>
            <PlanOtFields dateField={<ApplyDateField />} dateToField={<ApplyDateToField />} />
            <OvertimeDatesTable onBehalf={!!behalfEmploymentId} />
            {/* The second month of a range comes under the table, so choosing dates never pushes the table down. */}
            {laterFigures && <OvertimeMonthCard figures={laterFigures} today={today} line />}

            {/* The day, with the same rows for every date: a dash where there is nothing to say yet. */}
            {oneDate && <ApplyDayDetails>
              <section className="rounded-md border border-border" aria-label={longDate}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-t-md bg-muted/50 px-3 py-2">
                  <h3 className="text-xs font-semibold">{longDate}</h3>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">{day ? (day.dayUse ? dayUsedText(tDay, day.dayUse.used) : t(KIND_LABEL[day.kind])) : '—'}</span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-3 py-2.5 text-xs sm:grid-cols-3">
                  <Fact label={t('otCalShift')} value={day ? shiftLine(day) : '—'} />
                  <Fact
                    label={t('otCalBreak')}
                    value={
                      day?.breakStart && day.breakEnd
                        ? `${day.breakStart} – ${day.breakEnd}`
                        : day?.breakMinutes
                          ? t('otCalBreakMinutes', { n: day.breakMinutes })
                          : '—'
                    }
                  />
                  <Fact label={t('otCalFrom')} value={fromKey ? t(fromKey) : '—'} />
                  <Fact
                    label={t('otCalActuallyClocked')}
                    value={
                      !isPast
                        ? '—'
                        : clocked?.checkInAt
                          ? `${clocked.checkInAt.slice(0, 5)} – ${clocked.checkOutAt?.slice(0, 5) ?? '—'}`
                          : t('otCalNoClockRecord')
                    }
                  />
                  <Fact label={t('otCalWorked')} value={clocked?.workedMinutes != null ? formatMinutesToHM(clocked.workedMinutes) : '—'} />
                  <Fact
                    label={t('otCalOvertimeRecorded')}
                    value={
                      clocked?.formulaOvertime
                        ? <FormulaOvertimeDuration record={clocked.formulaOvertime} showReference={false} />
                        : clocked?.otMinutes != null
                          ? formatMinutesToHM(clocked.otMinutes)
                          : '—'
                    }
                  />
                  <div className="col-span-full"><Fact label={tDay('also')} value={dayReferenceText(tDay, day?.dayUse, day?.shiftCode) ?? '—'} /></div>
                </dl>
                {/* A query result, never a standing sentence: the form once told brand-new employees they already had an
                    approved plan to withdraw. The refusal itself comes from the action, with the date in it. */}
                <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border px-3 py-2 text-xs" data-already-filed={plansOnDate.length}>
                  {plansOnDate.length > 0 ? (
                    <>
                      <span className="text-muted-foreground">{t('otCalAlreadyFiled')}</span>
                      {plansOnDate.map((p) => (
                        <span key={p.id} className="inline-flex items-center gap-1.5 tabular-nums">
                          <Pill status={p.status} label={statusLabel(p.status, t, true)} />
                          {p.plannedStartTime && p.plannedEndTime && (
                            <span className="text-muted-foreground">{`${p.plannedStartTime.slice(0, 5)} – ${p.plannedEndTime.slice(0, 5)}`}</span>
                          )}
                          {t('otCalHoursValue', { hours: formatMinutesToHM(p.requestedOtMinutes ?? 0) })}
                        </span>
                      ))}
                      {!behalfEmploymentId && (
                        <Link href={`${SELF_OVERTIME_PATH}?${selfOvertimeReturnQuery(manage.toString(), date, today)}`} className="font-medium text-primary underline-offset-2 hover:underline">
                          {t('otCalManageOnList')}
                        </Link>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground">{t('otApplyNothingFiled')}</span>
                  )}
                </div>
              </section>
            </ApplyDayDetails>}
          </ApplyDateScope>

          <div className="grid items-start gap-3 lg:grid-cols-2">
            <Field label={t('reasonRequired')} required requiredAriaLabel={t('reasonRequired')}>
              <input name="reason" required placeholder={t('otReasonPlaceholder')} className={inputCls} />
            </Field>
            <Field label={t('maRemarkLabel')}>
              <input name="remark" placeholder={t('maRemarkPlaceholder')} className={inputCls} />
            </Field>
            <Field label={t('maAttachmentLabel')}>
              <input
                type="file"
                name="attachment"
                accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
                className={`${inputCls} py-1.5 text-xs file:mr-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs`}
              />
              <span className="text-[11px] text-muted-foreground">{t('maAttachmentHelp')}</span>
            </Field>
            <Field label={t('otGoesToLabel')}>
              {route.available && <input type="hidden" name="workflowFingerprint" value={route.fingerprint} />}
              {behalfEmploymentId && <input type="hidden" name="onBehalfOf" value={behalfEmploymentId} />}
              <input type="hidden" name="returnQuery" value={returnQuery} />
              <div className="rounded-md border border-input bg-muted/40 px-3 py-2" data-approval-progress>{approver}</div>
              {route.available && <span className="text-[11px] text-muted-foreground">{t('otWorkflowGoesToHelp')}</span>}
            </Field>
          </div>

          {/* On a phone Submit is pinned to the bottom of the screen; from `lg` up it is an ordinary footer row. It moves
              with the columns above (c7c69a18): while the form is one column the pinned bar is what the picture draws.
              Only the two buttons are pinned: beside the sentence the bar was 157 px tall and lay over End Time. The
              wrapper dissolves on a phone (`contents`), so the bar still sticks within the whole form. */}
          <div className="contents lg:flex lg:items-center lg:justify-between lg:gap-3 lg:pt-3">
            {/* A refusal is said here, in the place of the sentence, so it moves nothing (9f7e15ef: the form holds still). */}
            <div className="min-h-20 pb-3 text-[11px] text-muted-foreground sm:min-h-14 lg:min-h-[3.25rem] lg:flex-1 lg:pb-0" data-apply-message>
              <AttendanceSubmissionError>
                <ApplyClaimMessage onBehalf={!!behalfEmploymentId}>
                  <p>{oneDate ? t('otApplySubmitHelp') : t('otRangeSubmitHelp')}{behalfEmploymentId ? '' : ` ${t('otApplyThenList')}`}</p>
                </ApplyClaimMessage>
              </AttendanceSubmissionError>
            </div>
            <div className="sticky bottom-0 -mx-4 -mb-4 flex shrink-0 items-center justify-end gap-2 rounded-b-[1.25rem] border-t border-border bg-card px-4 py-3 lg:static lg:m-0 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0" data-apply-bar>
              {/* d1ac7134 — Cancel saves nothing and goes back to where the form was opened. */}
              <Button asChild size="sm" variant="outline">
                <Link href={cancelHref} data-apply-cancel>{t('otApplyCancel')}</Link>
              </Button>
              <ApplySubmitButton available={route.available} />
            </div>
          </div>
          </ApplyDatesProvider>
        </OvertimeApplyForm>
      </Card>
    </>
  );
}

/** `CODE — Name · 09:00 – 18:00`, with whatever of it the day has; a dash on a day with neither. */
function shiftLine(d: OtPlanCalendarDay): string {
  const name = [d.shiftCode, d.shiftName].filter(Boolean).join(' — ');
  const hours = d.scheduleStart && d.scheduleEnd ? `${d.scheduleStart} – ${d.scheduleEnd}` : '';
  return [name, hours].filter(Boolean).join(' · ') || '—';
}

/** Two lines are kept for every value, so a day with a longer shift name or sentence does not move the fields below. */
function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="line-clamp-2 min-h-8 font-medium tabular-nums" title={typeof value === 'string' ? value : undefined}>{value}</dd>
    </div>
  );
}
