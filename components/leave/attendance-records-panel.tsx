'use client';
import { useCallback, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Drawer } from '@/components/ui/drawer';
import { theadCls } from '@/components/ui';
import { clockRecordLines, clockTimeMinutes, clockTimeText, dayRowTimes, type ClockTime } from '@/lib/clock-records';
import { formatDmy } from '@/lib/date-display';
import { DAY_DASH } from '@/lib/day-format';
import { attendanceConcern, enteredTimes, type AttendanceRecordsView } from '@/lib/leave-credit-grant';
import type { LeaveCreditDayType } from '@/lib/leave-credit-day-type';
import { cn } from '@/lib/utils';
import { ClockedText } from './clocked-text';
import type { GrantRowView } from './leave-credit-grant-rows';
import { useAnswers, useRetryFocus } from './use-answers';

type RecordsAction = (workedDate: string, employmentId: string) => Promise<AttendanceRecordsView>;
/** What the panel needs to know of a date in the form. */
type RecordsRow = Pick<GrantRowView, 'key' | 'workedDate' | 'dayType' | 'attendance' | 'concern' | 'claimStart' | 'claimEnd'>;

const DAY_KIND = { rest_day: 'dayKind.restDay', off_day: 'dayKind.offDay', holiday: 'dayKind.holiday', workday: 'dayKind.workday' } as const satisfies Record<LeaveCreditDayType, string>;

/**
 * 3f49a779 · VIEW ATTENDANCE RECORDS: what attendance holds for one date of the form, opened over the page so nothing typed
 * is lost, with one click to any other date in it.
 *
 * FOR REFERENCE ONLY. It changes nothing, and nothing it reads reaches the credit. A failed read says so and can be tried again;
 * it is never shown as "no records".
 */
export function AttendanceRecordsPanel({
  rows,
  showing,
  onShow,
  employmentId,
  employee,
  recordsAction,
  daysByHr = false,
}: {
  rows: readonly RecordsRow[];
  /** The row shown, or null while the panel is closed. */
  showing: number | null;
  onShow: (key: number | null) => void;
  employmentId: string;
  employee: AttendanceRecordsView['employee'] | null;
  recordsAction: RecordsAction;
  /** 08baa4ba · HR enters the days on this form, so there are no entered times to compare the records with. */
  daysByHr?: boolean;
}) {
  const t = useTranslations('admin.leaveCredit.page');
  // The date stays on the panel while it slides out.
  const [shown, setShown] = useState(showing);
  if (showing !== null && showing !== shown) setShown(showing);
  const row = rows.find((candidate) => candidate.key === shown);

  return (
    <Drawer
      open={showing !== null && row !== undefined}
      onOpenChange={(open) => {
        if (!open) onShow(null);
      }}
      title={t('records.title')}
      description={
        employee && (
          <span data-testid="attendance-records-employee">
            <strong className="block text-sm font-semibold text-foreground">{employee.name}</strong>
            {[employee.code, employee.companyName].filter(Boolean).join(' · ')}
          </span>
        )
      }
      footer={
        row && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{t('records.reference')}</span>
            <a
              href={`/attendance/individual/${row.workedDate}?emp=${employmentId}`}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 lg:min-h-6"
              data-testid="attendance-records-open-day"
            >
              {t('records.openDay')}
            </a>
          </div>
        )
      }
    >
      {row && <Records rows={rows} row={row} onShow={onShow} employmentId={employmentId} recordsAction={recordsAction} daysByHr={daysByHr} />}
    </Drawer>
  );
}

/** Mounted with the panel, so every opening reads afresh; the dates looked at since stay read. */
function Records({
  rows,
  row,
  onShow,
  employmentId,
  recordsAction,
  daysByHr,
}: {
  rows: readonly RecordsRow[];
  row: RecordsRow;
  onShow: (key: number) => void;
  employmentId: string;
  recordsAction: RecordsAction;
  daysByHr: boolean;
}) {
  const t = useTranslations('admin.leaveCredit.page');
  const td = useTranslations('admin.leaveCredit.declared');
  const tr = useTranslations('replacementRequest');
  const locale = useLocale();
  const { answers, askAgain } = useAnswers([row.workedDate], useCallback((date: string) => recordsAction(date, employmentId), [recordsAction, employmentId]));
  const answer = answers[row.workedDate];
  const heading = useRef<HTMLHeadingElement>(null);
  const retryFocus = useRetryFocus(answer?.failed === true, heading);

  const dayName = (date: string) =>
    `${new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))} ${formatDmy(date)}`;
  /** What the form already knows about a date, so the dates that need a look can be told apart before they are opened. */
  const known = (other: RecordsRow) => {
    if (other.attendance === 'unavailable') return t('records.notLoaded');
    if (other.concern === 'noClockIn' || other.concern === 'noClockOut') return t(`records.${other.concern}`);
    return other.dayType === '' ? '' : tr(DAY_KIND[other.dayType]);
  };
  // A date entered twice is one date here.
  const dates = rows.filter((other, index) => other.workedDate && rows.findIndex((first) => first.workedDate === other.workedDate) === index);

  return (
    <div className="space-y-5 text-sm">
      <section aria-labelledby="attendance-records-dates">
        <h3 id="attendance-records-dates" className="mb-2 text-xs font-medium text-muted-foreground">{t('records.dates')}</h3>
        <ul className="flex flex-wrap gap-2">
          {dates.map((other) => {
            const selected = other.workedDate === row.workedDate;
            return (
              <li key={other.key}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onShow(other.key)}
                  className={cn('min-h-11 rounded-lg border px-3 py-1.5 text-left', selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:bg-muted')}
                  data-testid="attendance-records-date"
                >
                  <span className="block font-medium text-foreground">{dayName(other.workedDate)}</span>
                  <span className="block min-h-4 text-xs text-muted-foreground">{[known(other), selected && t('records.showing')].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="attendance-records-day" className="space-y-5" data-testid="attendance-records-day" data-date={row.workedDate}>
        <h3 id="attendance-records-day" ref={heading} tabIndex={-1} className="text-base font-semibold text-foreground">{dayName(row.workedDate)}</h3>
        <div aria-live="polite" className="min-h-14" data-testid="attendance-records-state">
          {!answer || answer.asking ? (
            <p className="content-center rounded-md border border-border bg-muted/40 px-3 py-4 text-muted-foreground">{t('records.loading')}</p>
          ) : answer.failed ? (
            <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-3" data-testid="attendance-records-failed">
              <p className="font-medium text-foreground">
                {t('records.failed')}{' '}
                <button type="button" {...retryFocus} onClick={() => askAgain([row.workedDate])} className="inline-flex min-h-11 items-center underline underline-offset-2 lg:min-h-6" data-testid="attendance-records-retry">
                  {tr('table.dayTypeRetry')}
                </button>
              </p>
              {/* Only where it is true: a date the server refused is not saved by this. */}
              {row.attendance !== 'refused' && (
                <p className="text-muted-foreground">
                  <strong className="font-medium text-foreground">{t('records.stillAdd')}</strong> {daysByHr ? td('recordsFailedBody') : t('records.failedBody')}
                </p>
              )}
            </div>
          ) : (
            <DayState day={answer.value} row={row} />
          )}
        </div>
        {answer && !answer.failed && <Day day={answer.value} row={row} daysByHr={daysByHr} />}
      </section>
    </div>
  );
}

/** What to look at on this day, in words: the same check and the same sentences as under the date on the page. */
function DayState({ day, row }: { day: AttendanceRecordsView; row: RecordsRow }) {
  const t = useTranslations('admin.leaveCredit.page');
  const concern = attendanceConcern(day, { start: row.claimStart, end: row.claimEnd });
  if (concern === 'noRecords' && day.records.length === 0)
    return <p className="rounded-md border border-border bg-muted/40 px-3 py-4 text-foreground" data-testid="attendance-records-none">{t('records.none')}</p>;
  return (
    <p className={cn('rounded-md border px-3 py-4', concern ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100' : 'border-border bg-muted/40 text-foreground')}>
      <ClockedText concern={concern} clocked={day} entered={{ start: row.claimStart, end: row.claimEnd }} shiftEnd={row.dayType === 'workday' ? day.shiftEnd : null} />
      {concern && row.attendance !== 'refused' && <> {t('records.stillAdd')}</>}
    </p>
  );
}

function Day({ day, row, daysByHr }: { day: AttendanceRecordsView; row: RecordsRow; daysByHr: boolean }) {
  const t = useTranslations('admin.leaveCredit.page');
  const tr = useTranslations('replacementRequest');
  const nextDay = (time: string) => t('nextDay', { time });
  const text = (time: ClockTime | null) => clockTimeText(time, nextDay) ?? DAY_DASH;

  const whole = dayRowTimes(day.clockIn, day.clockOut);
  const entered = enteredTimes({ start: row.claimStart, end: row.claimEnd });
  const single = clockRecordLines(day.records);
  const hasTimes = day.clockIn !== null || day.clockOut !== null;
  // A day whose times have no single records behind them shows those times, as one line.
  const lines = single.length > 0 ? single : hasTimes ? [{ ...whole, places: [] }] : [];
  const anyNextDay = [...lines, entered].some(({ clockIn, clockOut }) => clockIn?.nextDay || clockOut?.nextDay);
  const shiftTimes = day.shiftStart && day.shiftEnd ? `${day.shiftStart.slice(0, 5)} – ${day.shiftEnd.slice(0, 5)}` : null;
  const plan = day.approvedOtPlan;
  const planText = !plan ? t('records.noPlan') : plan.start && plan.end ? `${plan.start.slice(0, 5)} – ${plan.end.slice(0, 5)}` : tr('table.attendanceOtPlanApproved');

  return (
    <>
      {!daysByHr && (hasTimes || entered.clockIn || entered.clockOut) && (
        <section aria-labelledby="attendance-records-compare">
          <h4 id="attendance-records-compare" className="mb-2 font-semibold text-foreground">{t('records.compare')}</h4>
          <table className="w-full text-sm" data-testid="attendance-records-compare">
            <thead className={theadCls}>
              <tr>
                <td className="px-2 py-2" />
                <th scope="col" className="px-2 py-2 font-medium">{tr('sectionB.extendedStart')}</th>
                <th scope="col" className="px-2 py-2 font-medium">{tr('sectionB.extendedEnd')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {([['entered', t('records.entered'), entered], ['clocked', t('records.clocked'), whole]] as const).map(([key, label, times]) => (
                <tr key={key}>
                  <th scope="row" className="px-2 py-2 text-left font-normal text-muted-foreground">{label}</th>
                  <td className="px-2 py-2 tabular-nums text-foreground">{text(times.clockIn)}</td>
                  <td className="px-2 py-2 tabular-nums text-foreground">{text(times.clockOut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <TimeBars
            bars={[
              { label: t('records.barEntered'), fill: 'bg-blue-600 dark:bg-blue-400', lines: [entered] },
              { label: t('records.barClocked'), fill: 'bg-emerald-600 dark:bg-emerald-400', lines },
            ]}
          />
        </section>
      )}

      {lines.length > 0 && (
        <section aria-labelledby="attendance-records-list">
          <h4 id="attendance-records-list" className="mb-2 font-semibold text-foreground">{t('records.records')}</h4>
          <table className="w-full table-fixed text-sm" data-testid="attendance-records-list">
            <thead className={theadCls}>
              <tr>
                <th scope="col" className="w-10 px-2 py-2 font-medium">{t('records.number')}</th>
                <th scope="col" className="px-2 py-2 font-medium">{t('records.clockIn')}</th>
                <th scope="col" className="px-2 py-2 font-medium">{t('records.clockOut')}</th>
                <th scope="col" className="px-2 py-2 font-medium">{t('records.place')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lines.map((line, index) => (
                <tr key={index} className="align-top" data-testid="attendance-records-line">
                  <td className="px-2 py-2 tabular-nums text-muted-foreground">{index + 1}</td>
                  <td className="px-2 py-2 tabular-nums">{line.clockIn ? text(line.clockIn) : <Missing>{t('records.noClockIn')}</Missing>}</td>
                  <td className="px-2 py-2 tabular-nums">{line.clockOut ? text(line.clockOut) : <Missing>{t('records.noClockOut')}</Missing>}</td>
                  <td className="px-2 py-2 [overflow-wrap:anywhere]">{line.places.length > 0 ? line.places.join(', ') : <span className="text-muted-foreground">{t('records.noPlace')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {single.length === 0 && <p className="mt-2 text-xs text-muted-foreground" data-testid="attendance-records-times-only">{t('records.timesOnly')}</p>}
          {anyNextDay && <p className="mt-2 text-xs text-muted-foreground" data-testid="attendance-records-next-day">{t('records.nextDayNote')}</p>}
        </section>
      )}

      <section aria-labelledby="attendance-records-shift">
        <h4 id="attendance-records-shift" className="mb-2 font-semibold text-foreground">{t('records.shift')}</h4>
        <dl className="divide-y divide-border" data-testid="attendance-records-shift">
          {([
            [tr('sectionA.dayType'), tr(DAY_KIND[day.kind])],
            [t('records.scheduled'), [day.shiftCode, day.shiftName, shiftTimes].filter(Boolean).join(' · ') || t('records.noShift')],
            [t('records.plan'), planText],
          ] as const).map(([label, value]) => (
            <div key={label} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-foreground [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

function Missing({ children }: { children: string }) {
  return <span className="inline-block rounded-full border border-amber-300 bg-amber-50 px-2 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">{children}</span>;
}

type BarLine = { clockIn: ClockTime | null; clockOut: ClockTime | null };

/** The two sets of times as bars on one axis. A picture of the table above it and nothing more, so it is hidden from a screen reader. */
function TimeBars({ bars }: { bars: { label: string; fill: string; lines: readonly BarLine[] }[] }) {
  const minutes = bars.flatMap(({ lines }) => lines.flatMap(({ clockIn, clockOut }) => [clockIn, clockOut])).filter((time) => time !== null).map(clockTimeMinutes);
  if (minutes.length === 0) return null;
  const first = Math.floor(Math.min(...minutes) / 60);
  const last = Math.max(Math.ceil(Math.max(...minutes) / 60), first + 1);
  const at = (minute: number) => ((minute / 60 - first) / (last - first)) * 100;
  const step = Math.ceil((last - first) / 6);
  const hours = Array.from({ length: Math.floor((last - first) / step) + 1 }, (_, index) => first + index * step);

  return (
    <div aria-hidden className="mt-3 space-y-1.5 pr-3" data-testid="attendance-records-bars">
      {bars.map(({ label, fill, lines }) => (
        <div key={label} className="flex items-center gap-2">
          <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
          <span className="relative h-4 min-w-0 flex-1 rounded bg-muted">
            {lines.map(({ clockIn, clockOut }, index) => {
              const from = clockIn ?? clockOut;
              const to = clockOut ?? clockIn;
              if (!from || !to) return null;
              const start = at(clockTimeMinutes(from));
              // One time without the other is a mark, not a length.
              return <span key={index} className={cn('absolute inset-y-0.5 min-w-0.5 rounded-sm', fill)} style={{ left: `${start}%`, width: `${Math.max(at(clockTimeMinutes(to)) - start, 0)}%` }} />;
            })}
          </span>
        </div>
      ))}
      <div className="flex gap-2 text-[11px] tabular-nums text-muted-foreground">
        <span className="w-20 shrink-0" />
        <span className="relative h-4 flex-1">
          {hours.map((hour) => (
            <span key={hour} className={cn('absolute', hour > first && '-translate-x-1/2')} style={{ left: `${at(hour * 60)}%` }}>
              {String(hour % 24).padStart(2, '0')}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}
