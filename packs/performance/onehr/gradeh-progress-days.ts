// The days a Grade H leader's progress email goes (live OneHR's `gradeh_lead_send_days`), with no database in it: the day
// their part opened for them, 3 days before it closes and the day it closes. Days are Malaysia days.
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { addDays } from './email-days';

export const LEAD_DAYS_BEFORE = [3, 0] as const;
/** Everyone the part waits for: whether all are done, and when the last one was (null: from the start). */
export type Awaited = { all: boolean; last: Date | null };
type Window = { opensAt?: string | null; closesAt?: string | null } | undefined;

/** `fallbackAt` is UTC 'YYYY-MM-DD HH:MM:SS'; blank means the part waits for nobody. */
const utcDate = (v: string) => new Date(`${v.replace(' ', 'T')}Z`);

/** When a part first opened, or opens, for one leader: the earlier of the fallback time and the moment everyone it waits for
 * was done, never before its window. Null: no such time, so it has not opened. */
export function firstOpen(window: Window, fallbackAt: string, waits: Awaited): Date | null {
  // A part with no opening date has not opened (gradehWindowShut).
  if (!window?.opensAt) return null;
  const start = new Date(window.opensAt);
  if (!fallbackAt) return start;
  const fallback = utcDate(fallbackAt);
  const at = [...Number.isNaN(fallback.getTime()) ? [] : [fallback], ...waits.all ? [waits.last ?? start] : []]
    .sort((a, b) => a.getTime() - b.getTime())[0];
  return at ? (at > start ? at : start) : null;
}

/** The send days of one part. Opened after the send time: the next day. A closing day before the first one is dropped. */
export function sendDays(window: Window, opened: Date | null, sendTime: string): Set<string> {
  const days = new Set<string>();
  if (!opened) return days;
  const day = todayInKualaLumpur(opened);
  const first = opened.getTime() > Date.parse(`${day}T${sendTime}:00+08:00`) ? addDays(day, 1) : day;
  days.add(first);
  if (window?.closesAt) {
    const close = todayInKualaLumpur(new Date(window.closesAt));
    for (const n of LEAD_DAYS_BEFORE) if (addDays(close, -n) >= first) days.add(addDays(close, -n));
  }
  return days;
}
