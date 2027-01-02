// The days a Grade H leader's progress email goes (live OneHR's `gradeh_lead_send_days`), with no database in it: the day
// their part opened for them, 3 days before it closes and the day it closes. Days are Malaysia days.
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { addDays, firstSendDay, LEAD_DAYS_BEFORE } from './email-days';

/** Everyone the part waits for: whether all are done, and when the last one was (null: from the start). */
export type Awaited = { all: boolean; last: Date | null };
type Window = { opensAt?: string | null; closesAt?: string | null } | undefined;

/** `fallbackAt` is UTC 'YYYY-MM-DD HH:MM:SS'; blank means the part waits for nobody. */
export const utcDate = (v: string) => new Date(`${v.replace(' ', 'T')}Z`);

/** When a part first opened, or opens, for one leader: the earlier of the fallback time and the moment everyone it waits for
 * was done, never before its opening date when it has one. With no fallback time, the opening date. Null: neither, so there is
 * no such time. */
export function firstOpen(window: Window, fallbackAt: string, waits: Awaited): Date | null {
  const start = window?.opensAt ? new Date(window.opensAt) : null;
  if (!fallbackAt) return start;
  const fallback = utcDate(fallbackAt);
  // Done with no time on record counts from the start.
  const at = [...Number.isNaN(fallback.getTime()) ? [] : [fallback], ...waits.all ? [waits.last ?? start ?? new Date(0)] : []]
    .sort((a, b) => a.getTime() - b.getTime())[0];
  return at ? (start && start > at ? start : at) : null;
}

/** The send days of one part. Opened after the send time: the next day. A closing day before the first one is dropped.
 * `noFirstDay`: the part has no day it opens on, so only the days counted back from the close go. */
export function sendDays(window: Window, opened: Date | null, sendTime: string, noFirstDay = false): Set<string> {
  const days = new Set<string>();
  if (!opened && !noFirstDay) return days;
  const first = opened ? firstSendDay(opened, sendTime) : '';
  if (first) days.add(first);
  if (window?.closesAt) {
    const close = todayInKualaLumpur(new Date(window.closesAt));
    for (const n of LEAD_DAYS_BEFORE) if (addDays(close, -n) >= first) days.add(addDays(close, -n));
  }
  return days;
}

/** A part's send days for one leader. As live OneHR, a part with no opening date and no fallback time has no first day and
 * still goes 3 days before it closes and the day it closes. */
export function leadDays(window: Window, fallbackAt: string, waits: Awaited, sendTime: string): Set<string> {
  return sendDays(window, firstOpen(window, fallbackAt, waits), sendTime, !window?.opensAt && !fallbackAt);
}
