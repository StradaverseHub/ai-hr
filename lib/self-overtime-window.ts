import { isCalendarDate } from './calendar-date';
import { addDaysIso, addMonths, isMonthParam, monthOf, monthRange } from './roster-month';

/**
 * Board 9f7e15ef — the date range Self Overtime shows, resolved in one place for the page, its links, the filter and
 * the address an application returns to.
 *
 * The page opens on the first day of the month three months back, to the last day of this month. `today` is always the
 * Kuala Lumpur calendar day (lib/hr-date.ts todayInKualaLumpur) and is passed in, never read from a clock here.
 *
 * The default is not written into the address, so a bookmark of the plain page keeps moving with the month. Dates in the
 * address are the reader's own. `preset=custom` with an empty date keeps that end open, as it always has. An address
 * without any dates (including the retired "Last 3 months and upcoming" links, which carried none) opens the default.
 */
export const SELF_OVERTIME_PATH = '/attendance/plan-ot';

export type SelfOvertimeRange = { from?: string; to?: string };
type Params = { preset?: string; from?: string; to?: string };

export function selfOvertimeDefaultRange(today: string): { from: string; to: string } {
  const month = monthOf(today);
  return { from: monthRange(addMonths(month, -3)).from, to: monthRange(month).to };
}

/** The two shortcuts that fill From and To (D1). */
export function selfOvertimeShortcutRanges(today: string): { thisMonth: { from: string; to: string }; lastMonth: { from: string; to: string } } {
  const month = monthOf(today);
  return { thisMonth: monthRange(month), lastMonth: monthRange(addMonths(month, -1)) };
}

const sameRange = (a: SelfOvertimeRange, b: SelfOvertimeRange) => a.from === b.from && a.to === b.to;

export function resolveSelfOvertimeRange(params: Params, today: string): { range: SelfOvertimeRange; isDefault: boolean } {
  const fallback = selfOvertimeDefaultRange(today);
  const from = params.from && isCalendarDate(params.from) ? params.from : undefined;
  const to = params.to && isCalendarDate(params.to) ? params.to : undefined;
  if (params.preset !== 'custom' && from === undefined && to === undefined) return { range: fallback, isDefault: true };
  const range = { from, to };
  return { range, isDefault: sameRange(range, fallback) };
}

/** What an address carries for a range: nothing for the default, and `preset=custom` when an end is open. */
export function selfOvertimeRangeParams(range: SelfOvertimeRange, isDefault: boolean): { preset?: string; from?: string; to?: string } {
  if (isDefault) return { preset: undefined, from: undefined, to: undefined };
  return { preset: range.from && range.to ? undefined : 'custom', from: range.from, to: range.to };
}

/** The first day after the range, when the range ends today or later; otherwise null. An older range was chosen to look
 *  back, and an open one hides nothing, so neither says that later applications exist. */
export function dayAfterSelfOvertimeRange(range: SelfOvertimeRange, today: string): string | null {
  if (!range.to || range.to < today) return null;
  const next = addDaysIso(range.to, 1);
  return isCalendarDate(next) ? next : null;
}

/**
 * The query an accepted application returns to: the view and range the employee came from (`returnQuery`, a posted
 * field), widened by whole months where a new date falls outside: `date` to `lastDate` for an application of several dates.
 * Every value is parsed and rebuilt here, so posted text never becomes part of an address. The status and the search are left
 * out: they could hide the new application.
 */
export function selfOvertimeReturnQuery(returnQuery: string, date: string, today: string, lastDate = date): string {
  const posted = new URLSearchParams(returnQuery.slice(0, 500));
  const view = posted.get('view');
  const out = new URLSearchParams();
  if (view === 'calendar') {
    const month = posted.get('month');
    out.set('view', 'calendar');
    out.set('month', isCalendarDate(date) ? monthOf(date) : isMonthParam(month) ? month : monthOf(today));
    return out.toString();
  }
  if (view === 'applications') out.set('view', 'applications');
  const { range } = resolveSelfOvertimeRange(
    { preset: posted.get('preset') ?? undefined, from: posted.get('from') ?? undefined, to: posted.get('to') ?? undefined },
    today,
  );
  const widened = isCalendarDate(date) && isCalendarDate(lastDate)
    ? {
        from: range.from && date < range.from ? monthRange(monthOf(date)).from : range.from,
        to: range.to && lastDate > range.to ? monthRange(monthOf(lastDate)).to : range.to,
      }
    : range;
  const params = selfOvertimeRangeParams(widened, sameRange(widened, selfOvertimeDefaultRange(today)));
  for (const [key, value] of Object.entries(params)) if (value) out.set(key, value);
  return out.toString();
}
