/**
 * OneHR's working days, in Malaysia time: Monday to Friday, less a public holiday. Days are
 * 'YYYY-MM-DD' strings (a Malaysian calendar day, as lib/hr-date gives it), so no time zone is
 * applied here. The holidays come from ai-hr's own list (working-days-store.ts), never a copy.
 *
 * A year with no holidays loaded is named, never counted as a year without holidays: a deadline
 * worked out over it could fall on a holiday.
 */

export type WorkingCalendar = {
  holidays: ReadonlySet<string>;
  /** Years that have at least one holiday loaded. */
  years: ReadonlySet<number>;
};

export type WorkingDayResult<T> = { ok: true; value: T } | { ok: false; missingYear: number };

/** The longest count asked for. A larger one is a mistake by the caller. */
const MAX_WORKING_DAYS = 400;

const yearOf = (day: string): number => Number(day.slice(0, 4));

function shift(day: string, by: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + by);
  return at.toISOString().slice(0, 10);
}

function assertDay(day: string): void {
  const at = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) {
    throw new RangeError('Not a calendar day.');
  }
}

/** A weekend is never a working day, whatever is loaded; a weekday needs its year's holidays. */
export function isWorkingDay(day: string, calendar: WorkingCalendar): WorkingDayResult<boolean> {
  assertDay(day);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return { ok: true, value: false };
  if (!calendar.years.has(yearOf(day))) return { ok: false, missingYear: yearOf(day) };
  return { ok: true, value: !calendar.holidays.has(day) };
}

/**
 * The n-th working day after `day` (the day itself never counts, even when it is a weekend or a
 * holiday). n = 0 gives `day` back unchanged.
 */
export function addWorkingDays(day: string, n: number, calendar: WorkingCalendar): WorkingDayResult<string> {
  assertDay(day);
  if (!Number.isInteger(n) || n < 0 || n > MAX_WORKING_DAYS) throw new RangeError('Not a count of working days.');
  let at = day;
  let left = n;
  while (left > 0) {
    at = shift(at, 1);
    const working = isWorkingDay(at, calendar);
    if (!working.ok) return working;
    if (working.value) left -= 1;
  }
  return { ok: true, value: at };
}

/** The last working day strictly before `day`: when a reminder for a due date goes. */
export function workingDayBefore(day: string, calendar: WorkingCalendar): WorkingDayResult<string> {
  assertDay(day);
  let at = day;
  for (;;) {
    at = shift(at, -1);
    const working = isWorkingDay(at, calendar);
    if (!working.ok) return working;
    if (working.value) return { ok: true, value: at };
  }
}
