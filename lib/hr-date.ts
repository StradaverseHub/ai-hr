/**
 * The product's business-day clock. This is a Malaysia product: the database session timezone is
 * Asia/Kuala_Lumpur (both the local dev cluster and the demo server), so SQL `current_date` names the
 * MYT calendar day. Every TypeScript rule that mirrors a SQL date comparison MUST compute "today" the
 * same way, or the two sides disagree for the eight hours between UTC and MYT midnight (00:00–08:00
 * MYT) — exactly the window the 0279 login-block matrix test caught failing.
 *
 * Canonical home of the helper previously defined in core/leave.ts (which now re-exports it): pure,
 * dependency-free, safe to import from leaf modules like core/employment-status.ts and from tests.
 *
 * The days people name in a request ("tomorrow", "next Friday", "esok", "下周五", "on the 13th") are this owner's too: the
 * rule lives beside it in ./hr-date-phrase.ts and reads "today" from todayInKualaLumpur here.
 */
import {dateTimeFormatter} from './date-time-formatter';
import {isCalendarDate} from './calendar-date';
export const HR_LOCAL_TZ = 'Asia/Kuala_Lumpur';
// Cache only immutable formatters. Each call still formats its own fresh instant, including midnight.
const localDateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:HR_LOCAL_TZ});
const localTimeFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:HR_LOCAL_TZ,hour:'2-digit',minute:'2-digit',hour12:false});

/** Shift a calendar day by months, clamping month-end without host timezone rollover. */
export function addCalendarMonths(day: string, months: number): string {
  if (!isCalendarDate(day) || !Number.isSafeInteger(months) || Math.abs(months) > 1200) throw new Error('Invalid calendar month offset.');
  const [year, month, date] = day.split('-').map(Number);
  const result = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(date, last));
  const value = result.toISOString().slice(0, 10);
  if (!isCalendarDate(value)) throw new Error('Calendar result is outside the supported date range.');
  return value;
}

/**
 * Board f9b437f4 — whole years from one calendar day to a later one (an age on a day): the year difference, less one
 * when the later day falls before the anniversary in its own year. Same reckoning as the payroll kernel's age at the
 * period end, so a 29 February anniversary counts from 1 March in a common year. Null when either day is not a real
 * calendar day or `to` is before `from` (an age that cannot be stated is never guessed).
 */
export function fullYearsBetween(from: string, to: string): number | null {
  if (!isCalendarDate(from) || !isCalendarDate(to) || to < from) return null;
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return ty - fy - (tm < fm || (tm === fm && td < fd) ? 1 : 0);
}

/** "Today" in the tenant's local (Asia/Kuala_Lumpur) calendar as ISO yyyy-mm-dd. */
export function todayInKualaLumpur(now: Date = new Date()): string {
  // en-CA yields yyyy-mm-dd; the timeZone shifts the wall-clock date to MYT before formatting.
  return localDateFormatter.format(now);
}

/**
 * Wall-clock time in the tenant's local calendar as HH:mm, 24-hour.
 *
 * Exists so a stamped date and its stamped time are read off the SAME clock. `Date.toTimeString()`
 * returns the HOST's local time, which is right on this deployment only because the box happens to be
 * set to MYT — pair it with a UTC date and a punch at 00:30 MYT records yesterday's date beside
 * today's time. Both halves now name the timezone explicitly rather than depending on the host.
 */
export function timeInKualaLumpur(now: Date = new Date()): string {
  return localTimeFormatter.format(now);
}

/** A Kuala Lumpur wall-clock minute as an `<input type="datetime-local">` value, "yyyy-mm-ddTHH:mm". */
export function kualaLumpurLocalInput(at: Date | number): string {
  const d = typeof at === 'number' ? new Date(at) : at;
  return `${todayInKualaLumpur(d)}T${timeInKualaLumpur(d)}`;
}

/**
 * The instant named by a Kuala Lumpur wall-clock "yyyy-mm-ddTHH:mm" (a datetime-local value), or null.
 * Malaysia keeps UTC+08:00 all year; the round trip through kualaLumpurLocalInput rejects impossible days
 * (2026-02-30) and hours instead of letting Date roll them into a neighbouring day.
 */
export function instantFromKualaLumpurLocal(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const at = Date.parse(`${value}:00+08:00`);
  return Number.isFinite(at) && kualaLumpurLocalInput(at) === value ? at : null;
}

/**
 * The years a payroll-period picker should offer: `back` years of history ending at today's, plus
 * `selected` whenever it falls outside that window (6babf4f6).
 *
 * The second half is the part that earns the helper. A link can legitimately carry an older year — a
 * statutory amendment, a re-filing, a bookmark — and the page resolves it correctly. But a `<select>`
 * whose `defaultValue` matches no `<option>` falls back to its FIRST option, so the screen would show
 * the right figures under the wrong year label. Newest first, matching every other year picker here.
 */
export function yearOptions(today: string, selected?: string, back = 6): string[] {
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: back + 1 }, (_, i) => String(thisYear - i));
  if (selected && /^\d{4}$/.test(selected) && !years.includes(selected)) {
    years.push(selected);
    years.sort((a, b) => b.localeCompare(a));
  }
  return years;
}

/**
 * cdb1c6ca — a payroll month ('YYYY-MM') as words in the reader's locale: "October 2026", "Oktober 2026".
 *
 * A pay period is a CALENDAR MONTH, not an instant, so it is formatted against a synthetic UTC date with
 * a UTC formatter — matched ends, so no host or tenant offset can move it into the neighbouring month.
 * Anything that is not a well-formed period is returned unchanged rather than formatted into a wrong one.
 */
export function formatPayPeriodMonth(payPeriod: string, locale: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(payPeriod);
  if (!m) return payPeriod;
  return dateTimeFormatter(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)),
  );
}

/**
 * c44996cc — a calendar day ('YYYY-MM-DD', e.g. an effective Resignation Date) in words in the reader's locale:
 * "31 October 2026". Same rule as `formatPayPeriodMonth`: a calendar day is not an instant, so it is formatted against a
 * synthetic UTC date with a UTC formatter. English reads day-month-year as the product's other dates do (en-GB), never
 * the US month-first order. Anything that is not a calendar day is returned unchanged.
 */
export function formatCalendarDayLong(day: string, locale: string): string {
  if (!isCalendarDate(day)) return day;
  return dateTimeFormatter(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))),
  );
}

/**
 * cc6006e7 — a day and a month that come round every year, in words in the reader's locale: "31 December", "31 Disember".
 * Same rule and same English order as `formatCalendarDayLong`. The synthetic year is a leap year, so 29 February has a name.
 */
export function formatDayAndMonth(month: number, day: number, locale: string): string {
  return dateTimeFormatter(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, day)));
}
