import { CalendarButton } from '@/components/leave/leave-calendar-client';
import { calendarColor } from '@/components/leave/leave-calendar-colors';
import { calendarWeeks, dayCode, leaveCalendarHref, shortDay, type CalendarDay, type LeaveCalendarQuery, type WeekBar } from '@/lib/leave-calendar';
import { cn } from '@/lib/utils';
import { barLabel, dayText, dmySpanText, weekdayName, type CalendarWords, type TypeById } from './text';

/** Month is this tall whatever the month: four to six weeks share it. Six weeks of three people and "+X more" fit. A week alone is as tall as one of six. */
const GRID = 'h-[46.5rem]', ONE_WEEK = 'h-[9.875rem]';
/** The app gives every button on a phone 2.75rem, and links and cells of a table a look of their own; a month has neither the room nor that meaning.
 * Entries stay 1.5rem apart, so that each still has the 24px that a finger needs, and the List has all of them at full size. */
const DENSE = 'min-h-0! min-w-0!';
const HEAD_REM = 2.25, DATE_REM = 1.5, ROW_REM = 1.5, WEEK_REM = 7.625;

/** The code in a box, as the key below the calendar shows it. Cut off, never wrapped, when HR's code is a long one. */
export function CodeChip({ children, className }: { children: string; className?: string }) {
  return <span className={cn('min-w-0 shrink-0 truncate rounded border border-current px-1 text-[0.6875rem] font-semibold leading-4', className)}>{children}</span>;
}

/**
 * Board ff39792c — a month, or one week, as a table: the days of the week are its columns, the weeks its rows. A leave of several days is one
 * button across its days; it stands in the cell of its first day in that week, and every cell says how many people are away.
 */
export function CalendarMonth({ days, query, month, words, typeOf, named, label }: {
  days: CalendarDay[]; query: LeaveCalendarQuery; /** The month in the heading, "2027-01": the other days are lighter. Null for a week: each day names its month. */ month: string | null;
  words: CalendarWords; typeOf: TypeById; /** Bars carry the person's name; without it, the leave type (somebody who sees only their own leave). */ named: boolean; label: string;
}) {
  const { t, locale } = words, weeks = calendarWeeks(days);
  return (
    <div className="@container overflow-hidden rounded-lg border border-border bg-card" data-testid="leave-calendar-month">
      <table aria-label={label} className={cn('w-full table-fixed border-separate border-spacing-0 text-sm', month === null ? ONE_WEEK : GRID)}>
        <colgroup><col style={{ width: 1 }} />{weeks[0]!.days.map((d) => <col key={d.day} />)}</colgroup>
        <thead>
          <tr style={{ height: `${HEAD_REM}rem` }}>
            <td className="border-b border-border bg-muted/50 p-0!" />
            {weeks[0]!.days.map((d) => (
              <th key={d.day} scope="col" className="truncate border-b border-border bg-muted/50 px-1! text-left @2xl:px-2! text-xs font-medium text-muted-foreground">{weekdayName(d.day, locale)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => (
            <tr key={week.days[0]!.day} style={{ height: month === null ? `${WEEK_REM}rem` : `calc((46.5rem - ${HEAD_REM}rem) / ${weeks.length})` }}>
              <th scope="row" className="relative p-0!"><span className="sr-only">{t('weekOf', { date: dmySpanText(t, week.days[0]!.day, week.days[6]!.day) })}</span></th>
              {week.days.map((d, column) => {
                const today = d.day === query.today, first = month === null || d.day.endsWith('-01');
                return (
                  <td key={d.day} data-day={d.day} data-total={d.total} className={cn('relative border-border p-0! align-top', column < 6 && 'border-r', w < weeks.length - 1 && 'border-b')}>
                    <span aria-hidden className={cn('absolute left-1 top-0.5 inline-flex h-5 min-w-5 items-center justify-center whitespace-nowrap rounded-full px-1 text-xs font-medium tabular-nums',
                      today ? 'bg-primary text-primary-foreground' : month === null || d.day.slice(0, 7) === month ? 'text-foreground' : 'text-muted-foreground')}>
                      {first ? shortDay(d.day) : Number(d.day.slice(8))}
                    </span>
                    <span className="sr-only">{t(today ? 'dayAwayToday' : 'dayAway', { date: dayText(words, d.day), count: d.total })}</span>
                    {week.bars.filter((b) => b.column === column).sort((a, b) => a.lane - b.lane).map((bar) => (
                      <Bar key={bar.key} bar={bar} href={leaveCalendarHref(query, { leaveId: bar.leaves[0]!.requestId, day: null })} typeOf={typeOf} named={named} label={barLabel(words, bar, typeOf, named)} />
                    ))}
                    {d.more > 0 && (
                      <CalendarButton id={`leave-more-${d.day}`} href={leaveCalendarHref(query, { day: d.day })} label={t('moreOn', { count: d.more, date: dayText(words, d.day) })} data-more-day={d.day}
                        className={cn(DENSE, 'absolute left-1 z-10 h-[1.375rem] max-w-[calc(100%-0.5rem)] truncate rounded px-1 text-left text-xs font-medium text-primary underline-offset-4 outline-none [text-decoration-line:underline] focus-visible:ring-2 focus-visible:ring-ring')}
                        style={{ top: `${DATE_REM + 3 * ROW_REM}rem` }}>
                        <span className="@max-2xl:hidden">{t('more', { count: d.more })}</span><span className="@2xl:hidden">+{d.more}</span>
                      </CalendarButton>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Bar({ bar, href, typeOf, named, label }: { bar: WeekBar; href: string; typeOf: TypeById; named: boolean; label: string }) {
  const types = bar.leaves.map((l) => typeOf(l.leaveTypeId)), color = calendarColor(types[0]!.color), typeNames = types.map((type) => type.name).join(' + ');
  const text = named ? (bar.span > 1 ? `${bar.name} · ${typeNames}` : bar.name) : typeNames;
  const goesOn = bar.leaves.some((l) => l.to > bar.to), wentOn = bar.leaves.some((l) => l.from < bar.from);
  return (
    <CalendarButton id={`leave-${bar.key}`} href={href} label={label} data-leave-request={bar.leaves[0]!.requestId} data-person={bar.personId} data-span={bar.span}
      className={cn(DENSE, 'absolute left-0.5 z-10 flex h-[1.375rem] items-center gap-1 overflow-hidden rounded border-l-4 px-1 text-left text-xs outline-none hover:brightness-95 focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring @max-2xl:border-l-2 @max-2xl:px-0.5 dark:hover:brightness-110',
        color.entry, color.edge, goesOn && 'rounded-r-none', wentOn && 'rounded-l-none')}
      style={{ top: `${DATE_REM + bar.lane * ROW_REM}rem`, width: `calc(${bar.span * 100}% + ${bar.span - 5}px)` }}>
      {bar.leaves.map((l, i) => <CodeChip key={i} className="max-w-full @max-2xl:border-0 @max-2xl:px-0">{dayCode(types[i]!.code, l)}</CodeChip>)}
      <span className={cn('min-w-0 flex-1 truncate', bar.span === 1 && '@max-2xl:hidden')}>{text}</span>
    </CalendarButton>
  );
}
