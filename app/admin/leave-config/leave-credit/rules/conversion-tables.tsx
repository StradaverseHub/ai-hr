'use client';

/**
 * cc6006e7 stage 2 (plan points 8 and 9) · THE FOUR CONVERSION TABLES of Credit Conversion Rules: one each for a normal working
 * day, an off day, a rest day and a public holiday, and the date a change starts on.
 *
 * It holds nothing: the draft and what it means are lib/replacement-credit-conversion-draft.ts, and Save belongs to the page.
 *
 * THE TABLES HOLD STILL. Every row is as tall as the longest thing its cells can say, the columns have fixed widths, the badge and the
 * line under a table stand in a space of fixed size, and each table keeps room for one more row than it opens with. So typing,
 * copying, removing a row and adding the first one move nothing; a longer table grows downwards by whole rows. A row is never moved
 * while the page is open. Measured in a real browser: test/cc6006e7-replacement-credit-rendered.test.ts.
 *
 * On a phone it stays a table: four short columns fit 311 px, and one row per line is how the rules are compared. The theme gives every
 * table cell wide margins, which four boxes in a row have no room for, so the cells here keep their own (the `!`). Measured with the
 * theme in six languages: test/replacement-credit-conversion-tables-cc6006e7.browser.test.tsx.
 */
import { useId, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Badge, btnGhost, inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { formatDmy } from '@/lib/date-display';
import { CONVERSION_DAY_TYPES, CONVERSION_LAST_START, CONVERSION_MAX_STEPS, type ConversionDayType, type ConversionStep, type ConversionTables } from '@/lib/replacement-credit-conversion';
import { copiedRows, readConversionRows, withRowAdded, type ConversionDraft, type ConversionRowDraft } from '@/lib/replacement-credit-conversion-draft';
import { cn } from '@/lib/utils';

/** The day types' names and a table in words, as the page and Change history say them. */
export function useConversionText() {
  const t = useTranslations('admin.replacementCreditConfig');
  const days: Record<ConversionDayType, string> = { workday: t('dayWorkday'), off_day: t('dayOffDay'), rest_day: t('dayRestDay'), holiday: t('dayHoliday') };
  /** 510 → "8h 30m". */
  const time = (total: number) => t('tableTime', { hours: Math.floor(total / 60), minutes: String(total % 60).padStart(2, '0') });
  /** "4h 00m = 0.50, 8h 00m = 1.00". */
  const steps = (list: readonly ConversionStep[]) =>
    list.length ? list.map((s) => t('tableStep', { time: time(s.from), days: s.days.toFixed(2) })).join(', ') : t('tableNoCredit');
  return { days, time, steps };
}

export function ConversionTablesEditor({
  draft,
  current,
  earliest,
  dateProblem,
  dateNeeded,
  onChange,
}: {
  draft: ConversionDraft;
  /** The tables that apply today. */
  current: ConversionTables;
  /** The first date a change may start on. */
  earliest: string;
  dateProblem: 'missing' | 'early' | null;
  /** False while the tables are the ones that apply today: a date would change nothing. */
  dateNeeded: boolean;
  onChange: (next: ConversionDraft) => void;
}) {
  const t = useTranslations('admin.replacementCreditConfig');
  const id = useId();
  const hints = {
    usual: t('conversionDateHint'),
    unneeded: t('conversionDateUnneeded'),
    missing: t('conversionDateMissing'),
    early: t('conversionDateEarly', { date: formatDmy(earliest) }),
  };
  const hint = dateProblem ?? (draft.startsOn !== '' && !dateNeeded ? 'unneeded' : 'usual');
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{t('conversionUses')}</p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-startsOn`} className="text-xs font-medium text-muted-foreground">
          {t('conversionFrom')}
        </label>
        <DateField
          id={`${id}-startsOn`}
          name="conversionStartsOn"
          label={t('conversionFrom')}
          value={draft.startsOn}
          min={earliest}
          emptyText={t('conversionNoDate')}
          onChange={(e) => onChange({ ...draft, startsOn: e.target.value })}
          aria-invalid={dateProblem ? true : undefined}
          aria-describedby={`${id}-startsOn-hint`}
          className={cn(inputCls, 'scroll-my-40 sm:max-w-56', dateProblem && 'border-destructive')}
        />
        {/* Every sentence this place can hold, on top of each other: it is as tall as the longest whatever it says. */}
        <span id={`${id}-startsOn-hint`} className="grid text-xs" data-testid="conversion-date-hint">
          {(Object.keys(hints) as (keyof typeof hints)[]).map((key) => (
            <span key={key} aria-hidden={key !== hint} className={cn('[grid-area:1/1]', key !== hint && 'invisible', dateProblem ? 'text-destructive' : 'text-muted-foreground')}>
              {hints[key]}
            </span>
          ))}
        </span>
      </div>
      <div className="@container">
        <div className="grid gap-x-8 gap-y-6 @3xl:grid-cols-2">
          {CONVERSION_DAY_TYPES.map((day) => (
            <OneTable
              key={day}
              day={day}
              rows={draft.tables[day]}
              today={current[day]}
              onChange={(rows) => onChange({ ...draft, tables: { ...draft.tables, [day]: rows } })}
              rowsOf={(other) => draft.tables[other]}
            />
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('tableHint')}</p>
    </div>
  );
}

/** One row's height, in every table and every language: three lines of the smallest text, or a box of a phone's height with room
 *  around it. */
const ROW = 'h-13';
/** Every table is at least this many rows tall below the row of 0 hours: the two it usually opens with, and one more. */
const ROWS_KEPT = 3;
const TH = 'px-1! py-2! align-bottom text-xs font-medium leading-4 text-muted-foreground [overflow-wrap:anywhere] first:pl-2!';
const TD = 'px-1! py-0! align-middle [overflow-wrap:anywhere] first:pl-2!';
/** On two lines it breaks before the time, not inside it. */
const UP_TO = 'text-xs leading-4 text-balance text-muted-foreground';
/** Remove: as wide as a finger needs on a phone, with the word beside a wider table. */
const TD_REMOVE = 'px-0! py-0! text-right align-middle @sm:pr-2!';
const bareInput = 'min-w-0 bg-transparent text-right tabular-nums outline-none focus-visible:shadow-none!';

function OneTable({
  day,
  rows,
  today,
  onChange,
  rowsOf,
}: {
  day: ConversionDayType;
  rows: ConversionRowDraft[];
  today: ConversionStep[];
  onChange: (rows: ConversionRowDraft[]) => void;
  rowsOf: (day: ConversionDayType) => ConversionRowDraft[];
}) {
  const t = useTranslations('admin.replacementCreditConfig');
  const text = useConversionText();
  const id = useId();
  const add = useRef<HTMLButtonElement>(null);
  const read = readConversionRows(rows);
  const table = text.days[day];
  const first = read.views.find((v) => v.problem !== null);
  const problem =
    first &&
    {
      start: t('tableProblemStart', { min: text.time(1), max: text.time(CONVERSION_LAST_START) }),
      credit: t('tableProblemCredit'),
      repeated: t('tableProblemRepeated', { time: Number.isFinite(first.from) ? text.time(first.from) : '' }),
    }[first.problem!];
  const same = read.steps !== null && read.steps.length === today.length && read.steps.every((s, i) => s.from === today[i].from && s.days === today[i].days);
  const badge = read.problems > 0 ? t('tableProblems', { count: read.problems }) : same ? t('tableSame') : t('tableChanged');
  const note = problem ?? (same ? '' : t('tableToday', { rules: text.steps(today) }));
  const upTo = (end: number | null | undefined) => (end === undefined ? t('tableNotSet') : end === null ? t('tableOpen') : t('tableLessThan', { time: text.time(end) }));
  const change = (key: string, value: Partial<ConversionRowDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...value } : r)));

  return (
    <section aria-labelledby={`${id}-title`} className="@container min-w-0" data-testid={`conversion-table-${day}`}>
      <div className="flex min-h-10 items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="min-w-0 flex-1 text-sm font-semibold text-foreground">
          {table}
        </h3>
        {/* A fixed width, so the name beside it breaks at the same place whatever the badge says. */}
        <span className="flex w-36 shrink-0 justify-end">
          <Badge variant={read.problems > 0 ? 'danger' : same ? 'default' : 'info'} className="max-w-full normal-case" title={badge} data-testid="conversion-badge">
            <span className="truncate">{badge}</span>
          </Badge>
        </span>
      </div>
      {/* Narrower than a phone of 360 px, the table slides inside its own frame and the page does not. */}
      <div className="overflow-x-auto">
        <table data-wrap-headings className="w-full min-w-72 table-fixed border-b border-border text-sm" aria-labelledby={`${id}-title`} aria-describedby={`${id}-note`}>
          <colgroup>
            <col className="w-30 @sm:w-36" />
            <col />
            <col className="w-17 @sm:w-24" />
            <col className="w-11 @sm:w-28" />
          </colgroup>
          <thead className="bg-muted/50 monolith:bg-transparent">
            <tr className="text-left">
              <th scope="col" className={TH}>{t('tableColFrom')}</th>
              <th scope="col" className={TH}>{t('tableColUpTo')}</th>
              <th scope="col" className={TH}>{t('tableColCredit')}</th>
              <th scope="col" className={TH}>
                <span className="sr-only">{t('tableRemove')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className={cn(ROW, 'border-t border-border/60')}>
              <td className={cn(TD, 'tabular-nums')}>{text.time(0)}</td>
              <td className={cn(TD, UP_TO)}>{upTo(read.firstStart)}</td>
              <td className={cn(TD, 'text-xs leading-4')}>{t('tableNoCredit')}</td>
              <td />
            </tr>
            {rows.map((row, i) => {
              const { problem: wrong, upTo: end } = read.views[i];
              const place = { table, row: i + 1 };
              const badStart = wrong === 'start' || wrong === 'repeated';
              return (
                <tr key={row.key} className={cn(ROW, 'border-t border-border/60')} data-testid="conversion-row">
                  <td className={TD}>
                    <span
                      className={cn(
                        inputCls,
                        'ui-control w-fit items-center gap-0.5 px-1.5 has-[:focus-visible]:border-ring has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/20',
                        badStart && 'border-destructive',
                      )}
                    >
                      <input
                        name={`conversion-${day}-hours`}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={2}
                        value={row.hours}
                        onChange={(e) => change(row.key, { hours: e.target.value })}
                        aria-label={t('tableHoursLabel', place)}
                        aria-invalid={badStart || undefined}
                        className={cn(bareInput, 'w-6')}
                      />
                      <span aria-hidden className="text-xs text-muted-foreground">{t('tableUnitHours')}</span>
                      <input
                        name={`conversion-${day}-minutes`}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={2}
                        value={row.minutes}
                        onChange={(e) => change(row.key, { minutes: e.target.value })}
                        aria-label={t('tableMinutesLabel', place)}
                        aria-invalid={badStart || undefined}
                        className={cn(bareInput, 'w-6')}
                      />
                      <span aria-hidden className="text-xs text-muted-foreground">{t('tableUnitMinutes')}</span>
                    </span>
                  </td>
                  <td className={cn(TD, UP_TO)} data-testid="conversion-up-to">
                    {upTo(end)}
                  </td>
                  <td className={TD}>
                    <input
                      name={`conversion-${day}-days`}
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={5}
                      value={row.days}
                      onChange={(e) => change(row.key, { days: e.target.value })}
                      aria-label={t('tableCreditLabel', place)}
                      aria-invalid={wrong === 'credit' || undefined}
                      className={cn(inputCls, 'w-14 px-2 text-right tabular-nums', wrong === 'credit' && 'border-destructive')}
                    />
                  </td>
                  <td className={TD_REMOVE}>
                    <button
                      type="button"
                      aria-label={t('tableRemoveLabel', place)}
                      onClick={() => {
                        onChange(rows.filter((r) => r.key !== row.key));
                        // Its own button goes with the row: the keyboard stays in this table.
                        add.current?.focus({ preventScroll: true });
                      }}
                      className="inline-flex h-9 max-w-full items-center justify-center text-muted-foreground @sm:justify-end hover:text-foreground"
                    >
                      <span className="hidden truncate text-sm @sm:inline">{t('tableRemove')}</span>
                      <X aria-hidden className="size-4 shrink-0 @sm:hidden" />
                    </button>
                  </td>
                </tr>
              );
            })}
            {/* The room kept for a first new row, or left by a removed one. */}
            {Array.from({ length: Math.max(0, ROWS_KEPT - rows.length) }, (_, i) => (
              <tr key={`room-${i}`} aria-hidden className={ROW}>
                <td colSpan={4} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Two lines, always: a problem or, for a changed table, today's rules. */}
      <p
        id={`${id}-note`}
        role="status"
        title={note || undefined}
        className={cn('mt-1.5 line-clamp-2 h-8 text-xs leading-4', problem ? 'text-destructive' : 'text-muted-foreground')}
        data-testid="conversion-note"
      >
        {note}
      </p>
      <div className="mt-1.5 flex items-center gap-2">
        <button
          ref={add}
          type="button"
          className={cn(btnGhost, 'max-w-1/2 shrink-0 disabled:opacity-50')}
          disabled={rows.length >= CONVERSION_MAX_STEPS}
          onClick={() => onChange(withRowAdded(rows))}
        >
          <span className="truncate">{t('tableAdd')}</span>
        </button>
        {/* A list that acts at once and goes back to its own name. Cancel undoes it like any other edit. It may be narrower than its own
            name, and Safari counts the part it cuts off as width of the page: the frame around it, with room for the focus ring, does not. */}
        <span className="-m-1 flex min-w-0 max-w-74 flex-1 overflow-x-clip p-1">
          <select
            value=""
            aria-label={t('tableCopyLabel', { table })}
            onChange={(e) => {
              const from = CONVERSION_DAY_TYPES.find((d) => d === e.target.value);
              if (from) onChange(copiedRows(rowsOf(from)));
            }}
            className={cn(inputCls, 'min-w-0')}
          >
            <option value="">{t('tableCopy')}</option>
            {CONVERSION_DAY_TYPES.filter((d) => d !== day).map((d) => (
              <option key={d} value={d}>
                {text.days[d]}
              </option>
            ))}
          </select>
        </span>
      </div>
    </section>
  );
}
