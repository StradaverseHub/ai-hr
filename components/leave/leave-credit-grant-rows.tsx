'use client';
import { useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, btnPrimary, inputCls, theadCls } from '@/components/ui';
import { SectionCard } from '@/components/ui/section-card';
import type { LeaveCreditClaimReview } from '@/lib/leave-credit-claim-review';
import type { LeaveCreditDayType } from '@/lib/leave-credit-day-type';
import type { AttendanceConcern, AttendanceRecordsView } from '@/lib/leave-credit-grant';
import { formatDmy } from '@/lib/date-display';
import { DAY_DASH, formatDays } from '@/lib/day-format';
import type { ExtendedHoursTiers } from '@/lib/extended-hours';
import { hoursText } from '@/lib/replacement-credit-settings';
import { cn } from '@/lib/utils';
import { AttendanceRecordsPanel } from './attendance-records-panel';
import { ClockedText, strong } from './clocked-text';
import { useCreditHours } from './credit-hours';
import { LeaveCreditClaimReviewNotice } from './leave-credit-claim-review';
import { useRetryFocus } from './use-answers';
import type { GrantAttendance } from './use-grant-reads';

/** One date of the form, worked out by leave-credit-request-table.tsx. Nothing is decided here. */
export type GrantRowView = {
  key: number;
  workedDate: string;
  dayType: LeaveCreditDayType | '';
  claimStart: string;
  claimEnd: string;
  /** The day type could not be read at all: the one read the row cannot do without. */
  dayFailed: boolean;
  /** Whether times can be entered. */
  windowLive: boolean;
  /** Null until a date is picked. */
  attendance: GrantAttendance | null;
  asking: boolean;
  /** What attendance holds, once known. */
  clocked: { clockIn: string | null; clockOut: string | null } | null;
  concern: AttendanceConcern | null;
  shiftEnd: string | null;
  review: LeaveCreditClaimReview | undefined;
  minutes: number | null;
  credit: number | null;
  overtimeMinutes: number;
  expiredNote: string | null;
  alreadyCredited: boolean;
  duplicate: boolean;
  belowThreshold: boolean;
  crossesMidnight: boolean;
  /** An ordinary working day, at a company that credits none. */
  earnsNothing: boolean;
};

/** What the button waits for, the first of them. */
export type GrantWait = 'employee' | 'refusal' | 'rows' | 'checking' | 'dates' | 'reason';

/** Cards while the section is narrower than this, a table from it on. The section's own width decides, not the window's. The theme
 *  gives every table cell a height of its own, which in a card would print one field over the next. */
export const CELL = 'block h-auto! min-w-0 @4xl:table-cell @4xl:px-2 @4xl:pb-1 @4xl:pt-3 @4xl:align-top';
/** The field's name inside a card; from the table on, the column heading names it. */
export const cardLabelCls = 'mb-1 block text-xs font-medium text-muted-foreground @4xl:hidden';
/** 44px to touch, the usual height with a mouse. */
export const touchCls = 'h-11 @4xl:h-9 @4xl:pointer-coarse:h-11';
/** Try again, inside the sentence it belongs to. Not the class `underline`: in a table the theme redraws that as a small row action
 *  (app/atelier.css), too low for a finger and without its line. */
export const retryCls = 'inline-flex min-h-11 items-center font-medium [text-decoration-line:underline] underline-offset-2 @4xl:min-h-6';
export const captionCls = 'mt-1 block min-h-4 text-[11px] leading-4 text-muted-foreground';
const warnCls = 'border-l-2 border-amber-500 pl-2 text-xs text-amber-900 dark:text-amber-200';
const errorCls = 'border-l-2 border-destructive pl-2 text-xs font-medium text-destructive';

/** The total is said once the figures rest, not at every key. */
const SAY_TOTAL_AFTER_MS = 700;

/**
 * 3f49a779 · HR'S ADD REPLACEMENT CREDIT, DRAWN: parts 2 and 3 of the page and the bar with the total.
 *
 * EACH DATE IS ONE BLOCK: a line with the date, day type, times, eligible hours and credit, and directly under it what attendance
 * holds and everything HR should know about that date. That second line has its place from the start, so an answer that arrives,
 * or an attendance that cannot be loaded, moves nothing.
 *
 * ONE SET OF FIELDS AT EVERY WIDTH: the table turns into cards with CSS alone. The visible controls carry no `name`; what is
 * posted is the row's hidden fields, present on every row, because the action reads the lists by position.
 *
 * THE FORM IS POSTED BY HAND, never as the form's own `action`: React empties the fields after one, and a refused credit must
 * keep everything typed, the agreement included.
 */
export function LeaveCreditGrantRows({
  employmentId,
  employee,
  replacementType,
  today,
  rows,
  tiers,
  consent,
  reason,
  total,
  refusal,
  waitsFor,
  saving,
  notice,
  submitAction,
  recordsAction,
  onDate,
  onTime,
  onAdd,
  onRemove,
  onRetry,
  onReason,
  onCancel,
}: {
  /** '' until an employee is picked: the rows stay closed. */
  employmentId: string;
  employee: AttendanceRecordsView['employee'] | null;
  replacementType: { id: string; name: string };
  today: string;
  rows: readonly GrantRowView[];
  tiers: ExtendedHoursTiers | null;
  /** First Schedule: the employee's own agreement has to be recorded. */
  consent: boolean;
  reason: string;
  total: { days: number; dates: number };
  /** Why this employee cannot be credited at all, in words. */
  refusal: string | null;
  /** Null when the credit can be added. */
  waitsFor: GrantWait | null;
  saving: boolean;
  /** Why the last save was refused. */
  notice: ReactNode;
  submitAction: (form: FormData) => void | Promise<void>;
  recordsAction: (workedDate: string, employmentId: string) => Promise<AttendanceRecordsView>;
  onDate: (key: number, value: string) => void;
  onTime: (key: number, field: 'claimStart' | 'claimEnd', value: string) => void;
  onAdd: () => void;
  onRemove: (key: number) => void;
  onRetry: (key: number) => void;
  onReason: (reason: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('replacementRequest');
  const hours = useCreditHours();
  const formId = useId();
  const closed = employmentId === '';
  const [showing, setShowing] = useState<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const why: Record<GrantWait, string> = {
    employee: t('add.pickEmployeeFirst'),
    refusal: refusal ?? '',
    rows: t('page.fixRows'),
    checking: t('page.checking'),
    dates: t('page.needDates'),
    reason: tr('table.reasonRequired'),
  };
  const totalText = t.rich('page.totalValue', { days: formatDays(total.days), count: total.dates, b: strong });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (waitsFor === null && !saving) void submitAction(new FormData(event.currentTarget));
  };
  /** A removed date takes its button with it: focus goes to the date that is now in its place. */
  const remove = (key: number, at: number) => {
    onRemove(key);
    setTimeout(() => formRef.current?.querySelectorAll<HTMLElement>('input[type="date"]')[Math.min(at, rows.length - 2)]?.focus(), 0);
  };

  /** A field reached with the keyboard is never left behind the bar. A browser scrolls only to what is outside the page's own window,
   *  and the bar lies inside it. Not for a button that is clicked: it would move away from under the pointer. */
  const clearOfBar = ({ target }: FocusEvent<HTMLFormElement>) => {
    requestAnimationFrame(() => {
      const bar = barRef.current;
      if (!bar || bar.contains(target)) return;
      if (target.getBoundingClientRect().bottom > bar.getBoundingClientRect().top && target.matches(':focus-visible')) target.scrollIntoView({ block: 'center' });
    });
  };

  const columns: [string, string][] = [
    [tr('workedDate'), '@4xl:w-[16%]'],
    [tr('sectionA.dayType'), '@4xl:w-[16%]'],
    [tr('sectionB.extendedStart'), '@4xl:w-[15%]'],
    [tr('sectionB.extendedEnd'), '@4xl:w-[15%]'],
    [tr('sectionB.eligibleMinutes'), '@4xl:w-[12%]'],
    [t('page.credit'), '@4xl:w-[15%]'],
  ];

  return (
    <>
      <form
        ref={formRef}
        onSubmit={submit}
        aria-label={t('add.title')}
        data-testid="leave-credit-request-form"
        onFocus={clearOfBar}
        className="space-y-4"
      >
        <input type="hidden" name="employmentId" value={employmentId} />
        <input type="hidden" name="leaveTypeId" value={replacementType.id} />

        <SectionCard
          index={2}
          title={t('page.dates')}
          description={<span data-testid="leave-credit-helper">{t('add.help')}</span>}
          aside={<span data-testid="leave-credit-leave-type">{tr('leaveType')}: {replacementType.name}</span>}
        >
          {closed && (
            <p className="mb-3 text-sm text-muted-foreground" data-testid="leave-credit-pick-employee-first">
              {t('add.pickEmployeeFirst')}
            </p>
          )}
          {/* `data-stacked-table`: the theme leaves the cells of a table that turns into cards alone, as in components/ui/stacked-table. */}
          <div data-stacked-table>
            <table className="block w-full text-sm @4xl:table @4xl:table-fixed" data-wrap-headings data-testid="leave-credit-table">
              <thead className={cn(theadCls, 'hidden @4xl:table-header-group')}>
                <tr>
                  {columns.map(([label, width]) => (
                    <th key={label} scope="col" className={cn('px-2 py-2 font-medium [overflow-wrap:anywhere]', width)}>
                      {label}
                    </th>
                  ))}
                  <th scope="col" className="px-2 py-2 text-right font-medium [overflow-wrap:anywhere] @4xl:w-[11%]">
                    {t('page.remove')}
                  </th>
                </tr>
              </thead>
              {rows.map((row, index) => (
                <DateBlock
                  key={row.key}
                  row={row}
                  number={index + 1}
                  id={`${formId}-${row.key}`}
                  closed={closed}
                  last={rows.length === 1}
                  today={today}
                  tiers={tiers}
                  onDate={onDate}
                  onTime={onTime}
                  onRemove={() => remove(row.key, index)}
                  onRetry={() => onRetry(row.key)}
                  onViewRecords={() => setShowing(row.key)}
                />
              ))}
            </table>
          </div>
          <Button type="button" variant="outline" onClick={onAdd} disabled={closed} data-testid="leave-credit-add-row" className="mt-4 h-11 sm:h-9 sm:pointer-coarse:h-11">
            {tr('addRow')}
          </Button>
        </SectionCard>

        <SectionCard index={3} title={t('add.reason')}>
          <textarea
            name="reason"
            required
            rows={3}
            value={reason}
            onChange={(event) => onReason(event.target.value)}
            aria-label={t('add.reason')}
            aria-describedby={`${formId}-reason`}
            className="block w-full max-w-3xl rounded-md border border-input bg-card px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 sm:text-sm"
          />
          <p id={`${formId}-reason`} className="mt-1.5 text-xs text-muted-foreground">
            {t('add.reasonPlaceholder')}. {tr('table.reasonPlaceholder')}
          </p>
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
            <div className="min-w-0 flex-1 basis-72">
              <p className="text-sm text-foreground">
                <span data-testid="leave-credit-total-label">{t('page.total')}</span>{' '}
                <span data-testid="leave-credit-total">{totalText}</span>
              </p>
              {tiers && (
                <p className="mt-0.5 text-xs text-muted-foreground" data-testid="leave-credit-rule">
                  {tr('table.companyRule', {
                    half: hours(tiers.extendedHalfDayMinutes),
                    full: hours(tiers.extendedFullDayMinutes),
                    breakTime: hours(tiers.extendedBreakMinutes),
                    graceTime: hours(tiers.extendedGraceMinutes),
                  })}
                </p>
              )}
              <SaidTotal text={`${t('page.total')}: ${formatDays(total.days)}, ${total.dates}`}>
                {t('page.total')} {totalText}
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
                  {t('add.submit')}
                </button>
              </div>
              {/* Its line is always there, so the buttons stay where they are when it empties. */}
              <p id={`${formId}-why`} className="min-h-4 text-xs text-muted-foreground" data-testid="leave-credit-why">
                {waitsFor === null ? '' : why[waitsFor]}
              </p>
            </div>
          </div>
        </div>
      </form>
      <AttendanceRecordsPanel
        rows={rows}
        showing={showing}
        onShow={setShowing}
        employmentId={employmentId}
        employee={employee}
        recordsAction={recordsAction}
      />
    </>
  );
}

/** One date: its fields on one line, and its messages directly under them. */
function DateBlock({
  row,
  number,
  id,
  closed,
  last,
  today,
  tiers,
  onDate,
  onTime,
  onRemove,
  onRetry,
  onViewRecords,
}: {
  row: GrantRowView;
  number: number;
  id: string;
  closed: boolean;
  last: boolean;
  today: string;
  tiers: ExtendedHoursTiers | null;
  onDate: (key: number, value: string) => void;
  onTime: (key: number, field: 'claimStart' | 'claimEnd', value: string) => void;
  onRemove: () => void;
  onRetry: () => void;
  onViewRecords: () => void;
}) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('replacementRequest');
  const locale = useLocale();
  /** How the date is called in the name of each of its controls. */
  const date = row.workedDate ? formatDmy(row.workedDate) : t('page.dateNumber', { number });
  const named = (field: string) => t('page.field', { field, date });
  const weekday = row.workedDate
    ? new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${row.workedDate}T00:00:00Z`))
    : '';
  const notes = `${id}-notes`;
  const time = (field: 'claimStart' | 'claimEnd', label: string, testId: string) => (
    <td className={CELL}>
      <span aria-hidden className={cardLabelCls}>{label}</span>
      <input
        type="time"
        value={row[field]}
        onChange={(event) => onTime(row.key, field, event.target.value)}
        disabled={closed || !row.windowLive}
        aria-label={named(label)}
        aria-describedby={notes}
        data-testid={testId}
        className={cn(inputCls, touchCls, 'text-base sm:text-sm', !row.windowLive && 'bg-muted')}
      />
    </td>
  );

  return (
    <tbody className="mb-4 block rounded-lg border border-border p-4 @4xl:mb-0 @4xl:table-row-group @4xl:rounded-none @4xl:border-0 @4xl:border-b @4xl:p-0" data-testid="leave-credit-date-block">
      <tr className="grid grid-cols-2 gap-3 @4xl:table-row" data-testid="leave-credit-row">
        {/* The card's own heading; a table has its column headings instead. */}
        <td className="col-span-2 block h-auto! text-sm font-semibold text-foreground @4xl:hidden">{t('page.dateNumber', { number })}</td>
        <td className={cn(CELL, 'col-span-2 @md:col-span-1')}>
          {/* The posted values, on every row whatever its state: the action reads the lists by position. Inside a cell, because
              a browser moves an input that is a direct child of a table row out of the table. */}
          <input type="hidden" name="workedDate" value={row.workedDate} />
          <input type="hidden" name="dayType" value={row.dayType} />
          <input type="hidden" name="claimStart" value={row.dayType === '' ? '' : row.claimStart} />
          <input type="hidden" name="claimEnd" value={row.dayType === '' ? '' : row.claimEnd} />
          {/* The credit shown, so the save can say when it works out another one. It is compared, never credited. */}
          <input type="hidden" name="shownDays" value={row.credit === null ? '' : String(row.credit)} />
          <span aria-hidden className={cardLabelCls}>{tr('workedDate')}</span>
          <input
            type="date"
            max={today}
            value={row.workedDate}
            disabled={closed}
            onChange={(event) => onDate(row.key, event.target.value)}
            aria-label={named(tr('workedDate'))}
            aria-describedby={notes}
            data-testid="leave-credit-date"
            className={cn(inputCls, touchCls, 'text-base sm:text-sm')}
          />
          <span className={captionCls}>{weekday}</span>
        </td>
        <td className={cn(CELL, 'col-span-2 @md:col-span-1')} data-testid="leave-credit-day-type">
          <span aria-hidden className={cardLabelCls}>{tr('sectionA.dayType')}</span>
          <DayType row={row} onRetry={onRetry} retryName={named(tr('table.dayTypeRetry'))} />
        </td>
        {time('claimStart', tr('sectionB.extendedStart'), 'leave-credit-claim-start')}
        {time('claimEnd', tr('sectionB.extendedEnd'), 'leave-credit-claim-end')}
        <td className={CELL}>
          <span aria-hidden className={cardLabelCls}>{tr('sectionB.eligibleMinutes')}</span>
          <span className="flex h-9 items-center tabular-nums" data-testid="leave-credit-eligible-minutes">
            {row.minutes === null ? DAY_DASH : hoursText(row.minutes)}
          </span>
        </td>
        <td className={CELL}>
          <span aria-hidden className={cardLabelCls}>{t('page.credit')}</span>
          <span className="flex h-9 items-center font-semibold tabular-nums" data-testid="leave-credit-row-credit">
            {formatDays(row.credit)}
          </span>
          <span className={captionCls}>{row.credit === null ? '' : t('page.byRule')}</span>
        </td>
        <td className={cn(CELL, 'col-span-2 text-right')}>
          <Button type="button" variant="ghost" onClick={onRemove} disabled={closed || last} aria-label={named(t('page.remove'))} className={cn(touchCls, 'text-primary underline underline-offset-4')} data-testid="leave-credit-remove-row">
            {t('page.remove')}
          </Button>
        </td>
      </tr>
      <tr className="mt-3 block @4xl:mt-0 @4xl:table-row">
        <td colSpan={7} className="block h-auto! @4xl:table-cell @4xl:pb-4">
          <div id={notes} aria-live="polite" className="space-y-2" data-testid="leave-credit-row-notes">
            <AttendanceLine row={row} named={named} onRetry={onRetry} onViewRecords={onViewRecords} closed={closed} />
            <DateNotes row={row} tiers={tiers} />
          </div>
        </td>
      </tr>
    </tbody>
  );
}

/** The day type from the roster or the holiday calendar. Read only: the save refuses any other. */
export function DayType({ row, onRetry, retryName }: { row: Pick<GrantRowView, 'workedDate' | 'dayType' | 'dayFailed'>; onRetry: () => void; retryName: string }) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('replacementRequest');
  if (row.dayType !== '') {
    const label = { rest_day: 'dayKind.restDay', off_day: 'dayKind.offDay', holiday: 'dayKind.holiday', workday: 'dayKind.workday' }[row.dayType];
    return (
      <>
        <span className="flex min-h-9 items-center font-medium text-foreground" data-testid="leave-credit-day-type-label">{tr(label)}</span>
        <span className={captionCls} data-testid="leave-credit-day-type-source">
          {row.dayType === 'holiday' ? tr('table.dayTypeFromHolidays') : t('page.fromRoster')}
        </span>
      </>
    );
  }
  if (!row.dayFailed)
    return (
      <>
        <span className="flex min-h-9 items-center text-muted-foreground">{row.workedDate ? t('page.readingDay') : DAY_DASH}</span>
        {/* The source's line has its place from the start, so the fields below stay put when the day type arrives. */}
        <span className={captionCls} />
      </>
    );
  return (
    <span className="block min-h-14 text-xs text-destructive">
      {tr('table.dayTypeLookupFailed')}{' '}
      <button type="button" onClick={onRetry} aria-label={retryName} className={retryCls} data-testid="leave-credit-day-type-retry">
        {tr('table.dayTypeRetry')}
      </button>
    </span>
  );
}

/** What attendance holds for the date, in one place of a steady height, with the way into the records behind it. */
function AttendanceLine({
  row,
  named,
  onRetry,
  onViewRecords,
  closed,
}: {
  row: GrantRowView;
  named: (field: string) => string;
  onRetry: () => void;
  onViewRecords: () => void;
  closed: boolean;
}) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('replacementRequest');
  const view = useRef<HTMLButtonElement>(null);
  const failed = row.attendance === 'unavailable' || row.attendance === 'refused';
  const retryFocus = useRetryFocus(failed, view);

  const tone = failed || row.concern ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100' : 'border-border bg-muted/40 text-foreground';
  return (
    <div className={cn('flex min-h-14 flex-col gap-2 rounded-md border px-3 py-2 text-sm @2xl:flex-row @2xl:items-center @2xl:justify-between', tone)} data-testid="leave-credit-attendance" data-state={row.attendance ?? 'none'}>
      <p className="min-h-10 min-w-0 content-center @2xl:min-h-0">
        <AttendanceText row={row} />{' '}
        {failed && (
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
          </button>
        )}
      </p>
      <Button ref={view} type="button" variant="outline" size="sm" onClick={onViewRecords} disabled={closed || !row.workedDate} aria-label={named(t('page.viewRecords'))} className="h-11 shrink-0 bg-card text-foreground @4xl:h-8 @4xl:pointer-coarse:h-11" data-testid="leave-credit-view-records">
        {t('page.viewRecords')}
      </Button>
    </div>
  );
}

function AttendanceText({ row }: { row: GrantRowView }) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('replacementRequest');
  if (row.attendance === null) return t('page.pickDate');
  if (row.attendance === 'checking' || row.asking) return t('page.checking');
  if (row.attendance === 'unavailable') return t.rich('page.unavailable', { b: strong });
  if (row.attendance === 'refused')
    return <span role="alert" data-testid="leave-credit-attendance-refused">{tr(`formulaReview.errors.${row.review?.basis === 'unavailable' ? row.review.reason : 'unavailable'}`)}</span>;
  return <ClockedText concern={row.concern} clocked={row.clocked} entered={{ start: row.claimStart, end: row.claimEnd }} shiftEnd={row.dayType === 'workday' ? row.shiftEnd : null} />;
}

/** Everything else to know about the date: what stops it first, then what only needs a look. */
function DateNotes({ row, tiers }: { row: GrantRowView; tiers: ExtendedHoursTiers | null }) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('replacementRequest');
  const hours = useCreditHours();
  const calculated = row.review?.basis === 'formula' && row.attendance !== 'refused' ? row.review : null;
  return (
    <>
      {row.alreadyCredited && <p className={errorCls} data-testid="leave-credit-row-already-credited">{t('add.alreadyCredited')}</p>}
      {row.duplicate && <p className={errorCls} data-testid="leave-credit-row-duplicate">{t('page.duplicateDate')}</p>}
      {row.earnsNothing && <p className={errorCls} data-testid="leave-credit-ordinary-earns-nothing">{tr('table.windowNotClaimed')}</p>}
      {row.belowThreshold && (
        <p className={errorCls} data-testid="leave-credit-below-threshold">{tr('sectionB.belowThreshold', { duration: hours(tiers?.extendedHalfDayMinutes ?? 240) })}</p>
      )}
      {calculated && (
        <div className="rounded-md border border-border p-3" data-testid="leave-credit-claim-reviews">
          <LeaveCreditClaimReviewNotice review={calculated} />
        </div>
      )}
      {row.overtimeMinutes > 0 && (
        <p className={warnCls} data-testid="leave-credit-row-overtime">{t('add.overtime', { hours: hoursText(row.overtimeMinutes) })}</p>
      )}
      {row.expiredNote && <p className={warnCls} data-testid="leave-credit-row-expired">{row.expiredNote}</p>}
      {row.crossesMidnight && <p className="text-xs text-muted-foreground" data-testid="leave-credit-crosses-midnight">{tr('table.crossesMidnight')}</p>}
    </>
  );
}

/** The total for a screen reader. The figure itself changes with every key; this follows once it has settled. */
export function SaidTotal({ text, children }: { text: string; children: ReactNode }) {
  const [said, setSaid] = useState<ReactNode>(null);
  const latest = useRef(children);
  useEffect(() => {
    latest.current = children;
  });
  useEffect(() => {
    const timer = setTimeout(() => setSaid(latest.current), SAY_TOTAL_AFTER_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return <span role="status" className="sr-only" data-testid="leave-credit-total-said">{said}</span>;
}
