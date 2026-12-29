import { dayPluralCategory, formatDays } from '@/lib/day-format';
import { spacedDate } from '@/lib/leave-details';
import { datePeriods, datesText, type LeaveQuantity } from '@/lib/leave-history-view';
import type { LeaveTranslate } from '@/lib/my-leave-history';

/** Amounts and dates in words, the same in the Leave History table and in its panel (board acb42d8f). */
export type HistoryWords = {
  /** `2.00 days`. */
  amount: (q: LeaveQuantity) => string;
  /** `2.00 days + 3.00 hours`: never one number over both. */
  amounts: (list: readonly LeaveQuantity[]) => string;
  /** `10 Aug 2026 to 12 Aug 2026`, or one date. */
  range: (from: string, to: string) => string;
  /** `10 Aug, 11 Aug`; `withYear` where nothing beside it says which year. */
  dates: (list: readonly string[], withYear?: boolean) => string;
  periods: (list: readonly { from: string; to: string }[], withYear?: boolean) => string;
};

export function historyWords({ t, ts, locale }: {
  /** The `admin.leaveManagement.history` namespace. */
  t: LeaveTranslate;
  /** The `leaveApplicationStatus` namespace, whose words for a range of dates this screen shares. */
  ts: LeaveTranslate;
  locale: string;
}): HistoryWords {
  const between = (from: string, to: string) => ts('dateRange', { from, to });
  // "1.00 day": one is one, however many decimals it is written with. Other amounts follow the language's rule for decimals.
  const amount = (q: LeaveQuantity) => t(q.unit === 'hour' ? 'amountHours' : 'amountDays', { v: formatDays(q.amount), cat: q.amount === 1 ? 'one' : dayPluralCategory(q.amount, locale) });
  return {
    amount,
    amounts: (list) => list.map(amount).join(' + '),
    range: (from, to) => (from === to ? spacedDate(from) : between(spacedDate(from), spacedDate(to))),
    dates: (list, withYear) => datesText(datePeriods(list), between, withYear),
    periods: (list, withYear) => datesText(list, between, withYear),
  };
}
