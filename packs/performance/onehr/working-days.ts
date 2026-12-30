/**
 * The one OneHR working-day rule: Monday to Friday, less the public holidays of the calendar the caller passes.
 * Days are 'YYYY-MM-DD' strings (a Malaysian calendar day, as lib/hr-date gives it), so no time zone is applied here.
 * No calendar means weekends only, and the screen that shows the date says so.
 *
 * Which calendar each reader uses:
 * - one person's own deadline: that person's employment calendar (dated assignment, else work state, else company);
 * - a deadline shared by one company: that company's calendar (country and default work state);
 * - a deadline across companies: none, weekends only.
 * The Round 2 default lock-by day is set for a business group, which spans companies: weekends only.
 *
 * The `Listed` functions count over the national list (working-days-store.ts), one list for everyone: a year with no
 * holidays loaded is named, never counted as a year without holidays.
 */
export type WorkingDayBasis = 'calendar' | 'weekends';

const NONE: ReadonlySet<string> = new Set();

export function isWorkingDay(day: string, holidays: ReadonlySet<string> = NONE): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday >= 1 && weekday <= 5 && !holidays.has(day);
}

function shift(day: string, by: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + by);
  return at.toISOString().slice(0, 10);
}

/** The date `n` working days after `day` (ISO dates); `day` itself is never counted. */
export function addWorkingDays(day: string, n: number, holidays: ReadonlySet<string> = NONE): string {
  let at = day;
  let left = n;
  while (left > 0) {
    at = shift(at, 1);
    if (isWorkingDay(at, holidays)) left -= 1;
  }
  return at;
}

export type WorkingCalendar = {
  holidays: ReadonlySet<string>;
  /** Years that have at least one holiday loaded. */
  years: ReadonlySet<number>;
};

export type WorkingDayResult<T> = { ok: true; value: T } | { ok: false; missingYear: number };

/** The longest count asked for. A larger one is a mistake by the caller. */
const MAX_WORKING_DAYS = 400;

function assertDay(day: string): void {
  const at = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) {
    throw new RangeError('Not a calendar day.');
  }
}

/** A weekend is never a working day, whatever is loaded; a weekday needs its year's holidays. */
export function isListedWorkingDay(day: string, calendar: WorkingCalendar): WorkingDayResult<boolean> {
  assertDay(day);
  if (!isWorkingDay(day)) return { ok: true, value: false };
  const year = Number(day.slice(0, 4));
  return calendar.years.has(year) ? { ok: true, value: isWorkingDay(day, calendar.holidays) } : { ok: false, missingYear: year };
}

/** The n-th working day after `day`, which itself never counts. n = 0 gives `day` back unchanged. */
export function addListedWorkingDays(day: string, n: number, calendar: WorkingCalendar): WorkingDayResult<string> {
  assertDay(day);
  if (!Number.isInteger(n) || n < 0 || n > MAX_WORKING_DAYS) throw new RangeError('Not a count of working days.');
  return step(day, n, 1, calendar);
}

/** The last working day strictly before `day`: when a reminder for a due date goes. */
export function listedWorkingDayBefore(day: string, calendar: WorkingCalendar): WorkingDayResult<string> {
  assertDay(day);
  return step(day, 1, -1, calendar);
}

function step(day: string, n: number, by: 1 | -1, calendar: WorkingCalendar): WorkingDayResult<string> {
  let at = day;
  for (let left = n; left > 0; ) {
    at = shift(at, by);
    const working = isListedWorkingDay(at, calendar);
    if (!working.ok) return working;
    if (working.value) left -= 1;
  }
  return { ok: true, value: at };
}
