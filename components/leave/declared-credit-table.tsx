'use client';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type FormEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, btnPrimary, inputCls } from '@/components/ui';
import { RequiredMark, SectionCard } from '@/components/ui/section-card';
import { clockTimeText, dayRowTimes, type ClockTime } from '@/lib/clock-records';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { attendanceConcern, creditedDaysFrom, type AttendanceConcern, type AttendanceRecordsView, type CreditDateView, type LeaveCreditGrantDayView } from '@/lib/leave-credit-grant';
import type { LeaveCreditDayType } from '@/lib/leave-credit-day-type';
import { cn } from '@/lib/utils';
import { AttendanceRecordsPanel } from './attendance-records-panel';
import { CELL, DayType, SaidTotal, captionCls, cardLabelCls, retryCls, touchCls } from './leave-credit-grant-rows';
import { useAnswers, useRetryFocus } from './use-answers';

/** What HR typed for one date. */
type Row = { key: number; workedDate: string; days: string; /** The days were left as they are and cannot be used. */ flagged: boolean };
const emptyRow = (key: number): Row => ({ key, workedDate: '', days: '', flagged: false });

/** One date as it is drawn: what HR typed, the day type from the roster, and what attendance holds beside it. */
type DateView = Row & {
  /** The days typed, when they can be used. */
  credit: number | null;
  dayType: LeaveCreditDayType | '';
  dayFailed: boolean;
  attendance: 'checking' | 'unavailable' | 'known' | null;
  asking: boolean;
  day: Extract<CreditDateView, { read: true }> | null;
  concern: AttendanceConcern | null;
  alreadyCredited: boolean;
  duplicate: boolean;
  /** An ordinary working day, at a company that credits none. */
  earnsNothing: boolean;
  expiredNote: string | null;
};

type Wait = 'employee' | 'refusal' | 'rows' | 'dates' | 'checking' | 'reason';

const noteCls = 'rounded-md border px-3 py-1 text-xs leading-5 @4xl:text-sm @4xl:leading-5';
const blueCls = 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100';
const yellowCls = 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100';
const redCls = 'border-destructive/40 bg-destructive/5 font-medium text-destructive';
const NO_TIMES = { start: '', end: '' };

/**
 * 08baa4ba · ADD REPLACEMENT CREDIT WHERE HR DECIDES THE DAYS: the dates, the reason and the bar with the total.
 *
 * THE DAYS ARE HR'S. The box starts empty and only HR writes in it: nothing here fills it in, rounds it or changes it, and what is
 * posted is the text as it was typed. The save checks it again and refuses what cannot be used.
 *
 * ATTENDANCE IS FOR REFERENCE. All dates are asked about in one question. An answer that is late, has one clock time missing or never
 * comes says so under its date and stops nothing. Only the day type, which comes from the roster, has to be known.
 *
 * NOTHING MOVES: the times and the notes under a date have their room from the start (939767d3). ONE SET OF FIELDS AT EVERY WIDTH,
 * posted by hand and by position, as in leave-credit-grant-rows.tsx.
 */
export function DeclaredCreditTable({
  employmentId,
  employee,
  today,
  consent,
  ordinaryDayAllowed,
  dayAction,
  datesAction,
  recordsAction,
  expiredNote,
  refusal,
  reason,
  onReason,
  saving,
  refusals,
  notice,
  submitAction,
  onEntered,
  onCancel,
}: {
  /** '' until an employee is picked: the dates stay closed. */
  employmentId: string;
  employee: AttendanceRecordsView['employee'] | null;
  today: string;
  /** First Schedule: the employee's own agreement has to be recorded. */
  consent: boolean;
  ordinaryDayAllowed: boolean;
  dayAction: (workedDate: string, employmentId: string) => Promise<LeaveCreditGrantDayView>;
  datesAction: (dates: string[], employmentId: string) => Promise<CreditDateView[]>;
  recordsAction: (workedDate: string, employmentId: string) => Promise<AttendanceRecordsView>;
  expiredNote: (workedDate: string) => string | null;
  /** Why this employee cannot be credited at all, in words. */
  refusal: string | null;
  reason: string;
  onReason: (reason: string) => void;
  saving: boolean;
  /** Counts the refused saves: each one has the dates read again, because something changed since. */
  refusals: number;
  /** Why the last save was refused. */
  notice: ReactNode;
  submitAction: (form: FormData) => void;
  onEntered: (entered: boolean) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('admin.leaveCredit');
  const td = useTranslations('admin.leaveCredit.declared');
  const tr = useTranslations('replacementRequest');
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(1)]);
  const [showing, setShowing] = useState<number | null>(null);
  const closed = employmentId === '';

  const change = (key: number, patch: Partial<Row>) => setRows((all) => all.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = () => setRows((all) => [...all, emptyRow(Math.max(...all.map((row) => row.key)) + 1)]);
  /** A removed date takes its button with it: focus goes to the date that is now in its place. */
  const remove = (key: number, at: number) => {
    setRows((all) => (all.length > 1 ? all.filter((row) => row.key !== key) : all));
    setTimeout(() => formRef.current?.querySelectorAll<HTMLElement>('input[type="date"]')[Math.min(at, rows.length - 2)]?.focus(), 0);
  };
  const entered = rows.some((row) => row.workedDate || row.days);
  useEffect(() => onEntered(entered), [entered, onEntered]);

  // ── What the server knows about the dates ───────────────────────────────────────────────────────────────────────────
  const dates = closed ? [] : [...new Set(rows.map((row) => row.workedDate).filter(Boolean))];
  const roster = useAnswers(dates, useCallback((date: string) => dayAction(date, employmentId), [dayAction, employmentId]));
  const question = JSON.stringify(dates);
  const attendance = useAnswers(
    dates.length > 0 ? [question] : [],
    useCallback((asked: string) => datesAction(JSON.parse(asked) as string[], employmentId), [datesAction, employmentId]),
  );
  /** Kept per date, so a date that is added or removed takes nothing away from the others while the new question is out. */
  const read = useMemo(() => {
    const found = new Map<string, Extract<CreditDateView, { read: true }>>();
    for (const { value } of Object.values(attendance.answers)) for (const day of value ?? []) if (day.read) found.set(day.workedDate, day);
    return found;
  }, [attendance.answers]);
  const answer = attendance.answers[question];
  const askAttendanceAgain = () => attendance.askAgain([question]);
  const refusalsRead = useRef(refusals);
  useEffect(() => {
    if (refusalsRead.current === refusals) return;
    refusalsRead.current = refusals;
    roster.askAgain(dates);
    askAttendanceAgain();
  });

  const views = rows.map((row): DateView => {
    const day = (answer?.value?.find((one) => one.workedDate === row.workedDate && one.read) as DateView['day'] | undefined) ?? read.get(row.workedDate) ?? null;
    const known = roster.answers[row.workedDate];
    const dayType = (row.workedDate && known?.value?.kind) || '';
    return {
      ...row,
      credit: creditedDaysFrom(row.days),
      dayType,
      dayFailed: known?.failed === true,
      attendance: row.workedDate === '' ? null : day ? 'known' : answer ? 'unavailable' : 'checking',
      asking: answer?.asking === true,
      day,
      concern: day && attendanceConcern(day, NO_TIMES),
      alreadyCredited: known?.value?.alreadyCredited === true,
      duplicate: row.workedDate !== '' && rows.some((other) => other.key !== row.key && other.workedDate === row.workedDate),
      earnsNothing: dayType === 'workday' && !ordinaryDayAllowed,
      expiredNote: (row.workedDate && expiredNote(row.workedDate)) || null,
    };
  });

  // ── What the button waits for ───────────────────────────────────────────────────────────────────────────────────────
  const typed = views.filter((row) => row.workedDate !== '' || row.days.trim() !== '');
  const needsAttention = (row: DateView) =>
    row.alreadyCredited || row.duplicate || row.earnsNothing || row.dayFailed || row.day?.overtimeClaimed === true || (row.days.trim() !== '' && row.credit === null);
  const waitsFor: Wait | null =
    closed ? 'employee'
    : refusal !== null ? 'refusal'
    : typed.some(needsAttention) ? 'rows'
    : typed.length === 0 || typed.some((row) => row.workedDate === '' || row.credit === null) ? 'dates'
    : typed.some((row) => row.dayType === '') ? 'checking'
    : reason.trim() === '' ? 'reason'
    : null;
  const why: Record<Wait, string> = {
    employee: t('add.pickEmployeeFirst'),
    refusal: refusal ?? '',
    rows: t('page.fixRows'),
    dates: td('needDates'),
    checking: t('page.readingDay'),
    reason: tr('table.reasonRequired'),
  };
  const counted = views.flatMap((row) => row.credit ?? []);
  const total = counted.reduce((sum, days) => sum + days, 0);
  const totalText = { days: formatDays(total, { decimals: 1 }), count: counted.length };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (waitsFor === null && !saving) submitAction(new FormData(event.currentTarget));
  };
  /** A field reached with the keyboard is never left behind the bar (leave-credit-grant-rows.tsx). */
  const clearOfBar = ({ target }: FocusEvent<HTMLFormElement>) => {
    requestAnimationFrame(() => {
      const bar = barRef.current;
      if (!bar || bar.contains(target)) return;
      if (target.getBoundingClientRect().bottom > bar.getBoundingClientRect().top && target.matches(':focus-visible')) target.scrollIntoView({ block: 'center' });
    });
  };

  const heading = 'px-3 py-2 align-middle text-xs font-semibold [overflow-wrap:anywhere]';
  return (
    <>
      <form ref={formRef} onSubmit={submit} onFocus={clearOfBar} aria-label={t('add.title')} data-testid="leave-credit-request-form" className="space-y-4">
        <input type="hidden" name="employmentId" value={employmentId} />

        {/* `!`: the theme takes the border off a card with a table in it, and this one stands between two others. */}
        <SectionCard className="border-border!" title={td('dates')} description={<span data-testid="leave-credit-helper">{td('help')}</span>}>
          {closed && (
            <p className="mb-3 text-sm text-muted-foreground" data-testid="leave-credit-pick-employee-first">
              {t('add.pickEmployeeFirst')}
            </p>
          )}
          <div data-stacked-table className="@4xl:overflow-hidden @4xl:rounded-lg @4xl:border @4xl:border-border">
            <table className="block w-full text-sm @4xl:table @4xl:table-fixed" data-wrap-headings data-testid="leave-credit-table">
              <thead className="hidden bg-muted/50 text-left text-muted-foreground @4xl:table-header-group">
                <tr>
                  <th scope="col" className={cn(heading, 'w-[19%]')}>
                    {td('dateWorked')}
                    <RequiredMark />
                  </th>
                  <th scope="col" className={cn(heading, 'w-[17%]')}>{td('dayType')}</th>
                  {[tr('sectionB.extendedStart'), tr('sectionB.extendedEnd')].map((label) => (
                    <th key={label} scope="col" className={cn(heading, 'w-[17.5%]')}>
                      {label}
                      <span className="block font-normal">{td('fromAttendance')}</span>
                    </th>
                  ))}
                  <th scope="col" className={cn(heading, 'w-[17%] text-foreground')}>
                    {td('creditedDays')}
                    <RequiredMark />
                    <span className="block font-normal">{td('youEnter')}</span>
                  </th>
                  <th scope="col" className={cn(heading, 'w-[12%]')}>
                    <span className="sr-only">{t('page.remove')}</span>
                  </th>
                </tr>
              </thead>
              {views.map((row, index) => (
                <DateBlock
                  key={row.key}
                  row={row}
                  number={index + 1}
                  id={`${formId}-${row.key}`}
                  closed={closed}
                  last={rows.length === 1}
                  today={today}
                  onChange={(patch) => change(row.key, patch)}
                  onRemove={() => remove(row.key, index)}
                  onRetryDay={() => roster.askAgain([row.workedDate])}
                  onRetryAttendance={askAttendanceAgain}
                  onViewRecords={() => setShowing(row.key)}
                />
              ))}
            </table>
          </div>
          <Button type="button" variant="outline" onClick={add} disabled={closed} data-testid="leave-credit-add-row" className="mt-4 h-11 sm:h-9 sm:pointer-coarse:h-11">
            {td('addDate')}
          </Button>
        </SectionCard>

        <SectionCard
          title={
            <>
              {t('add.reason')}
              <RequiredMark />
            </>
          }
        >
          <textarea
            name="reason"
            required
            rows={3}
            value={reason}
            onChange={(event) => onReason(event.target.value)}
            aria-label={t('add.reason')}
            className="block w-full rounded-md border border-input bg-card px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 sm:text-sm"
          />
          {consent && (
            <label className="mt-4 flex min-h-11 max-w-3xl cursor-pointer items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40">
              <input type="checkbox" name="firstScheduleConsent" required className="mt-0.5 size-5 shrink-0" />
              <span className="text-foreground">{t('add.firstScheduleConsentLabel')}</span>
            </label>
          )}
        </SectionCard>

        <div ref={barRef} className="sticky bottom-0 z-20 space-y-3 rounded-[1.25rem] border border-border bg-card px-4 py-3 shadow-[var(--shadow-card)]" data-testid="leave-credit-bar">
          {notice}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground" data-testid="leave-credit-total-label">{td('total')}</p>
              <p className="text-xs text-muted-foreground" data-testid="leave-credit-total">
                {td.rich('totalValue', { ...totalText, b: (chunks) => <strong className="mr-1 text-2xl font-bold tabular-nums text-foreground">{chunks}</strong> })}
              </p>
              <SaidTotal text={`${totalText.days} ${totalText.count}`}>
                {td('total')} {td.rich('totalValue', { ...totalText, b: (chunks) => chunks })}
              </SaidTotal>
            </div>
            <div className="flex w-full flex-col gap-1 sm:w-auto sm:items-end">
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onCancel} data-testid="leave-credit-cancel" className="h-11 flex-1 sm:h-9 sm:flex-none sm:pointer-coarse:h-11">
                  {t('add.cancel')}
                </Button>
                <button
                  type="submit"
                  disabled={waitsFor !== null}
                  aria-busy={saving}
                  aria-disabled={saving || undefined}
                  aria-describedby={`${formId}-why`}
                  className={cn(btnPrimary, 'h-11 flex-1 sm:h-9 sm:flex-none sm:pointer-coarse:h-11')}
                  data-testid="leave-credit-submit"
                >
                  {td('submit')}
                </button>
              </div>
              {/* Its line is always there, so the buttons stay where they are when it empties. */}
              <p id={`${formId}-why`} className="min-h-8 text-xs text-muted-foreground sm:min-h-4" data-testid="leave-credit-why">
                {waitsFor === null ? '' : why[waitsFor]}
              </p>
            </div>
          </div>
        </div>
      </form>
      <AttendanceRecordsPanel
        rows={views.map((row) => ({ key: row.key, workedDate: row.workedDate, dayType: row.dayType, attendance: row.attendance, concern: row.concern, claimStart: '', claimEnd: '' }))}
        showing={showing}
        onShow={setShowing}
        employmentId={employmentId}
        employee={employee}
        recordsAction={recordsAction}
        daysByHr
      />
    </>
  );
}

/** One date: its fields on one line, and its notes directly under them. */
function DateBlock({
  row,
  number,
  id,
  closed,
  last,
  today,
  onChange,
  onRemove,
  onRetryDay,
  onRetryAttendance,
  onViewRecords,
}: {
  row: DateView;
  number: number;
  id: string;
  closed: boolean;
  last: boolean;
  today: string;
  onChange: (patch: Partial<Row>) => void;
  onRemove: () => void;
  onRetryDay: () => void;
  onRetryAttendance: () => void;
  onViewRecords: () => void;
}) {
  const t = useTranslations('admin.leaveCredit');
  const td = useTranslations('admin.leaveCredit.declared');
  const tr = useTranslations('replacementRequest');
  const locale = useLocale();
  /** How the date is called in the name of each of its controls. */
  const date = row.workedDate ? formatDmy(row.workedDate) : t('page.dateNumber', { number });
  const named = (field: string) => t('page.field', { field, date });
  const weekday = row.workedDate
    ? new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${row.workedDate}T00:00:00Z`))
    : '';
  const notes = `${id}-notes`;
  const viewRecords = useRef<HTMLButtonElement>(null);
  const times = dayRowTimes(row.day?.clockIn ?? null, row.day?.clockOut ?? null);
  /** Text, never a field: these are attendance's. While they are being read this is not yet "none". */
  const time = (label: string, value: ClockTime | null, testId: string, caption: ReactNode) => (
    <td className={cn(CELL, '@4xl:px-3')}>
      <span className={cardLabelCls}>
        {label} <span className="font-normal">({td('fromAttendance')})</span>
      </span>
      <span className="flex min-h-10 items-center tabular-nums text-muted-foreground @4xl:min-h-9" data-testid={testId}>
        {row.attendance === 'checking' ? '…' : (clockTimeText(value, (at) => t('page.nextDay', { time: at })) ?? '-')}
      </span>
      <span className={captionCls}>{caption}</span>
    </td>
  );

  return (
    <tbody className="mb-4 block rounded-lg border border-border p-4 last:mb-0 @4xl:mb-0 @4xl:table-row-group @4xl:rounded-none @4xl:border-0 @4xl:border-t @4xl:p-0" data-testid="leave-credit-date-block">
      <tr className="grid grid-cols-2 gap-3 @4xl:table-row" data-testid="leave-credit-row">
        {/* The card's own heading; a table has its column headings instead. */}
        <td className="col-span-2 block h-auto! text-sm font-semibold text-foreground @4xl:hidden">{t('page.dateNumber', { number })}</td>
        <td className={cn(CELL, 'col-span-2 @md:col-span-1 @4xl:px-3')}>
          {/* The posted values, on every row whatever its state: the action reads the lists by position. Inside a cell, because
              a browser moves an input that is a direct child of a table row out of the table. */}
          <input type="hidden" name="workedDate" value={row.workedDate} />
          <input type="hidden" name="dayType" value={row.dayType} />
          <input type="hidden" name="creditedDays" value={row.days} />
          <span aria-hidden className={cardLabelCls}>
            {td('dateWorked')}
            <RequiredMark />
          </span>
          <input
            type="date"
            max={today}
            value={row.workedDate}
            disabled={closed}
            required
            onChange={(event) => onChange({ workedDate: event.target.value })}
            aria-label={named(td('dateWorked'))}
            aria-describedby={notes}
            data-testid="leave-credit-date"
            className={cn(inputCls, touchCls, 'text-base sm:text-sm')}
          />
          <span className={captionCls}>{weekday}</span>
        </td>
        <td className={cn(CELL, 'col-span-2 @md:col-span-1 @4xl:px-3')} data-testid="leave-credit-day-type">
          <span aria-hidden className={cardLabelCls}>{td('dayType')}</span>
          <DayType row={row} onRetry={onRetryDay} retryName={named(tr('table.dayTypeRetry'))} />
        </td>
        {time(
          tr('sectionB.extendedStart'),
          times.clockIn,
          'leave-credit-attendance-start',
          <button
            ref={viewRecords}
            type="button"
            onClick={onViewRecords}
            disabled={closed || !row.workedDate}
            aria-label={named(t('page.viewRecords'))}
            className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline-offset-2 [text-decoration-line:underline] disabled:text-muted-foreground disabled:[text-decoration-line:none] @4xl:min-h-6 @4xl:pointer-coarse:min-h-11"
            data-testid="leave-credit-view-records"
          >
            {td('viewRecords')}
          </button>,
        )}
        {time(tr('sectionB.extendedEnd'), times.clockOut, 'leave-credit-attendance-end', null)}
        <td className={cn(CELL, 'col-span-2 @md:col-span-1 @4xl:px-3')}>
          <span aria-hidden className={cn(cardLabelCls, 'text-foreground')}>
            {td('creditedDays')}
            <RequiredMark /> <span className="font-normal">({td('youEnter')})</span>
          </span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={row.days}
            disabled={closed}
            required
            onChange={(event) => onChange({ days: event.target.value, flagged: row.flagged && creditedDaysFrom(event.target.value) === null })}
            onBlur={() => onChange({ flagged: row.days.trim() !== '' && row.credit === null })}
            aria-label={named(td('creditedDays'))}
            aria-describedby={notes}
            aria-invalid={row.flagged || undefined}
            data-testid="leave-credit-days"
            // The one box HR fills in stands out from the times beside it. `!`: the theme gives every field the same border.
            className={cn(inputCls, touchCls, 'text-base tabular-nums sm:text-sm', row.flagged ? 'border-destructive!' : 'border-primary!')}
          />
        </td>
        <td className={cn(CELL, 'col-span-2 text-right @md:col-span-1 @md:self-end @4xl:px-3 @4xl:text-left')}>
          <Button type="button" variant="ghost" onClick={onRemove} disabled={closed || last} aria-label={named(t('page.remove'))} className={cn(touchCls, 'text-primary underline-offset-4 [text-decoration-line:underline] @4xl:px-0')} data-testid="leave-credit-remove-row">
            {t('page.remove')}
          </Button>
        </td>
      </tr>
      <tr className="mt-3 block @4xl:mt-0 @4xl:table-row">
        <td colSpan={6} className="block h-auto! @4xl:table-cell @4xl:px-3 @4xl:pb-3">
          {/* Its room is there from the start, for a blue and a yellow note, so an answer that arrives moves nothing. */}
          <div id={notes} aria-live="polite" className="min-h-36 space-y-1 @md:min-h-28 @2xl:min-h-21 @4xl:min-h-18" data-testid="leave-credit-row-notes" data-attendance={row.attendance ?? 'none'}>
            <DateNotes row={row} named={named} onRetry={onRetryAttendance} viewRecords={viewRecords} />
          </div>
        </td>
      </tr>
    </tbody>
  );
}

/** What stops the date, in red; no attendance, in blue; and one yellow note with everything HR should look at. */
function DateNotes({ row, named, onRetry, viewRecords }: { row: DateView; named: (field: string) => string; onRetry: () => void; viewRecords: React.RefObject<HTMLButtonElement | null> }) {
  const t = useTranslations('admin.leaveCredit');
  const td = useTranslations('admin.leaveCredit.declared');
  const tr = useTranslations('replacementRequest');
  const failed = row.attendance === 'unavailable';
  const retryFocus = useRetryFocus(failed, viewRecords);
  const errors = [
    row.alreadyCredited && t('add.alreadyCredited'),
    row.duplicate && t('page.duplicateDate'),
    row.day?.overtimeClaimed && td('overtimeClaimed'),
    row.earnsNothing && tr('table.windowNotClaimed'),
    row.flagged && td('invalidDays'),
  ].filter((text) => typeof text === 'string');
  const looks = [
    (row.concern === 'noClockIn' || row.concern === 'noClockOut') && td(row.concern),
    row.credit !== null && row.credit > 1 && td('moreThanOne', { days: String(row.credit) }),
    row.day?.overtime === 'recorded' && !row.day.overtimeClaimed && td('overtime'),
    row.day?.overtime === 'unknown' && !row.day.overtimeClaimed && td('overtimeUnknown'),
    row.expiredNote,
  ].filter((text) => typeof text === 'string');
  return (
    <>
      {errors.map((text) => (
        <p key={text} className={cn(noteCls, redCls)} data-testid="leave-credit-row-error">{text}</p>
      ))}
      {row.attendance === 'checking' && <p className="px-3 py-1 text-xs leading-5 text-muted-foreground" data-testid="leave-credit-attendance-checking">{td('checking')}</p>}
      {row.concern === 'noRecords' && <p className={cn(noteCls, blueCls)} data-testid="leave-credit-no-attendance">{td('noRecords')}</p>}
      {(failed || looks.length > 0) && (
        <p className={cn(noteCls, yellowCls)} data-testid="leave-credit-row-check">
          {failed && (
            <>
              <span data-testid="leave-credit-attendance-failed">{row.asking ? t('page.checking') : td('notLoaded')}</span>{' '}
              <button
                {...retryFocus}
                type="button"
                onClick={onRetry}
                aria-disabled={row.asking || undefined}
                aria-label={named(tr('table.dayTypeRetry'))}
                className={retryCls}
                data-testid="leave-credit-attendance-retry"
              >
                {tr('table.dayTypeRetry')}
              </button>{' '}
            </>
          )}
          {looks.join(' ')}
        </p>
      )}
    </>
  );
}
