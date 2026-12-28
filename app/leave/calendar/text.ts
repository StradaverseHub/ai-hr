import type { WeekBar, DayLeave } from '@/lib/leave-calendar';
import { shortDay, shortSpan } from '@/lib/leave-calendar';
import { formatDmy } from '@/lib/date-display';
import { dateTimeFormatter } from '@/lib/date-time-formatter';
import { formatCalendarDayLong, formatPayPeriodMonth } from '@/lib/hr-date';
import type { LeaveTranslate } from '@/lib/my-leave-history';
import type { LeaveCalendarType } from '@/packs/leave/service';

/** What the parts of the Leave Calendar share: the words, and the leave types by id. */
export type CalendarWords = { /** The `leaveCalendar` namespace. */ t: LeaveTranslate; /** The `leave` namespace, for the half-day words of every leave list. */ tLeave: LeaveTranslate; locale: string };
export type TypeById = (id: string) => Pick<LeaveCalendarType, 'code' | 'name' | 'color'>;

/** The dates beside it are written "11-Jan-2027", so the year in words is the same one: Thai would count from another. */
const gregorian = (locale: string) => (locale === 'en' ? 'en' : `${locale}-u-ca-gregory-nu-latn`);
const weekday = (iso: string, locale: string) => dateTimeFormatter(gregorian(locale), { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

export const weekdayName = weekday;
/** "Mon, 11-Jan-2027". */
export const dayText = ({ t, locale }: CalendarWords, iso: string): string => t('dayHeading', { weekday: weekday(iso, locale), date: formatDmy(iso) });
/** "11 to 12 Jan", or the one day. */
export const spanText = (t: LeaveTranslate, from: string, to: string): string => (from === to ? shortDay(from) : t('range', shortSpan(from, to)));
export const dmySpanText = (t: LeaveTranslate, from: string, to: string): string => (from === to ? formatDmy(from) : t('range', { from: formatDmy(from), to: formatDmy(to) }));

/** "January 2027", "11 to 17 January 2027". */
export function periodText({ t, locale }: CalendarWords, from: string, to: string): string {
  const nextDay = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  if (from.endsWith('-01') && nextDay.endsWith('-01')) {
    const first = formatPayPeriodMonth(from.slice(0, 7), gregorian(locale)), last = formatPayPeriodMonth(to.slice(0, 7), gregorian(locale));
    return first === last ? first : t('range', { from: first, to: last });
  }
  const start = formatCalendarDayLong(from, gregorian(locale)), end = formatCalendarDayLong(to, gregorian(locale));
  if (from === to) return start;
  return from.slice(0, 7) === to.slice(0, 7) ? t('periodInMonth', { fromDay: Number(from.slice(8)), toDay: Number(to.slice(8)), from: start, to: end }) : t('range', { from: start, to: end });
}

export const partText = (t: LeaveTranslate, { part, hours }: Pick<DayLeave, 'part' | 'hours'>): string =>
  part === 'am' ? t('halfDayAm') : part === 'pm' ? t('halfDayPm') : part === 'hours' && hours !== null ? t('hours', { hours }) : t('fullDay');

/** What a bar says to a screen reader: the person, each leave type, its dates and the part of the day. */
export function barLabel(words: CalendarWords, bar: WeekBar, typeOf: TypeById, named: boolean): string {
  const { t } = words;
  const leaves = bar.leaves.map((l) => t('entryLeave', { type: typeOf(l.leaveTypeId).name, dates: l.part === 'full' ? dmySpanText(t, l.from, l.to) : dmySpanText(t, bar.from, bar.to), part: partText(t, l) }));
  return named ? t('entryOf', { name: bar.name, leave: leaves.join('; ') }) : leaves.join('; ');
}
