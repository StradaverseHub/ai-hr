/**
 * The one OneHR working-day rule: Monday to Friday, less the public holidays of the calendar the caller passes.
 * No calendar means weekends only, and the screen that shows the date says so.
 *
 * Which calendar each reader uses:
 * - one person's own deadline: that person's employment calendar (dated assignment, else work state, else company);
 * - a deadline shared by one company: that company's calendar (country and default work state);
 * - a deadline across companies: none, weekends only.
 * The Round 2 default lock-by day is set for a business group, which spans companies: weekends only.
 */
export type WorkingDayBasis = 'calendar' | 'weekends';

const NONE: ReadonlySet<string> = new Set();

export function isWorkingDay(day: string, holidays: ReadonlySet<string> = NONE): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday >= 1 && weekday <= 5 && !holidays.has(day);
}

/** The date `n` working days after `day` (ISO dates); `day` itself is never counted. */
export function addWorkingDays(day: string, n: number, holidays: ReadonlySet<string> = NONE): string {
  const d = new Date(`${day}T00:00:00Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isWorkingDay(d.toISOString().slice(0, 10), holidays)) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}
