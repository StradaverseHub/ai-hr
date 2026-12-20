/**
 * A date frame for test suites in which an ORDINARY employee books leave a few weeks ahead.
 *
 * Why it exists: core/leave.ts refuses an ordinary employee's request whose START date falls in a later
 * calendar (leave) year than the `today` the request is judged on (LeaveYearNotOpenError — the flat
 * future-leave-year gate). That gate is correct business behaviour. A suite that books "the first Monday at
 * least N days out, then a few weeks after it" against the real HR day therefore starts failing some time in
 * December, as soon as its booked span reaches 1 January.
 *
 * The frame keeps every booked date inside ONE leave year — the year of the day the application is judged on:
 *
 *   · `today` is the real HR day (todayInKualaLumpur). It is what the database stamps (created_at, so a
 *     request's appliedOn) and what a route handler that reads the clock judges against.
 *   · `applyOn` is the day the employee applies on — the `today` a suite passes to requestLeave and the other
 *     today-injectable services. It IS `today`, unless booking `leadDays`+ ahead with `lastOffset` more days
 *     after the Monday would cross 31 December. Then the application is judged on 1 January of the next year,
 *     the first day of the leave year the booked dates fall in. applyOn is therefore never before `today`.
 *   · `monday` is the first Monday at least `leadDays` after applyOn (so at least `leadDays` after `today`
 *     too), and every date from `monday` to `monday + lastOffset` lies in applyOn's calendar year.
 *
 * The relative layout a suite relies on (a Monday at least `leadDays` out, weeks after it, the notice the
 * employee gives) is the same on every run date; only which leave year it lands in moves.
 */
import { todayInKualaLumpur } from '../../lib/hr-date';

const DAY_MS = 86_400_000;

/** Shift an ISO calendar day by whole days (UTC arithmetic, no host timezone involved). */
export const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The first Monday on or after `iso`. */
export const mondayOnOrAfter = (iso: string): string => {
  let d = iso;
  while ((new Date(`${d}T00:00:00Z`).getUTCDay() || 7) !== 1) d = addDays(d, 1);
  return d;
};

const yearOf = (iso: string) => Number(iso.slice(0, 4));

export type LeaveBookingFrame = {
  /** The real HR day: what the database stamps and what clock-reading route handlers judge against. */
  today: string;
  /** The day the application is judged on (the `today` passed to the services). Never before `today`. */
  applyOn: string;
  /** The first Monday at least `leadDays` after applyOn; monday..monday+lastOffset share applyOn's year. */
  monday: string;
};

export function leaveBookingFrame(p: {
  /** Minimum calendar days from the application day to the Monday. */
  leadDays: number;
  /** The furthest day the suite books, counted in days after the Monday (Mon–Fri of week 0 ⇒ 4). */
  lastOffset: number;
  /** The real HR day; defaults to todayInKualaLumpur(). Injectable for the frame's own unit test. */
  today?: string;
}): LeaveBookingFrame {
  const today = p.today ?? todayInKualaLumpur();
  if (!Number.isInteger(p.leadDays) || p.leadDays < 0 || !Number.isInteger(p.lastOffset) || p.lastOffset < 0) {
    throw new Error('leadDays and lastOffset must be non-negative whole days');
  }
  // 1 January + lead (up to 6 more days to reach a Monday) + the span must still end inside that year.
  if (p.leadDays + 6 + p.lastOffset > 364) throw new Error('The booked span cannot fit inside one leave year');
  const monday = mondayOnOrAfter(addDays(today, p.leadDays));
  if (yearOf(monday) === yearOf(today) && yearOf(addDays(monday, p.lastOffset)) === yearOf(today)) {
    return { today, applyOn: today, monday };
  }
  const applyOn = `${yearOf(today) + 1}-01-01`;
  return { today, applyOn, monday: mondayOnOrAfter(addDays(applyOn, p.leadDays)) };
}
