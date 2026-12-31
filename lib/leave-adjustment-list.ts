/**
 * 864b2f2d: THE ADDRESS OF THE LEAVE ADJUSTMENTS LIST. Its filters, and the adjustment whose details are open. Pure, so
 * the page, the filter form and the details drawer read and write one vocabulary.
 */
import { isCalendarDate } from './calendar-date';
import { formatDays } from './day-format';
import { addCalendarMonths } from './hr-date';

export const ADJUSTMENTS_HREF = '/admin/leave-config/adjustments';
export const ADJUSTMENTS_NEW_HREF = `${ADJUSTMENTS_HREF}/new`;
export const ADJUSTMENTS_HISTORY_HREF = `${ADJUSTMENTS_HREF}/history`;
/** The query parameter that holds the adjustment whose details are open. */
export const ADJUSTMENT_DETAILS_PARAM = 'details';
/** "Recent" on the list; View History has no limit. */
export const RECENT_ADJUSTMENT_MONTHS = 12;

export type AdjustmentDirection = 'add' | 'deduct';
export type LeaveAdjustmentFilters = {
  companyId?: string;
  leaveTypeId?: string;
  direction?: AdjustmentDirection;
  /** Adjustment Date, inclusive, as Malaysian days. */
  from?: string;
  to?: string;
  /** Employee name or Employee ID. */
  search?: string;
};

/** 470dbc9d — Add Adjustment with one employee, and a leave type, chosen already: a link from an employee Generate Entitlement leaves
 *  to HR. The page checks both again for whoever opens it, and leaves out what they may not choose. */
export function adjustmentForHref(employmentId: string, leaveTypeId?: string | null): string {
  return `${ADJUSTMENTS_NEW_HREF}?${new URLSearchParams({ employee: employmentId, ...(leaveTypeId ? { leaveType: leaveTypeId } : {}) })}`;
}
export function adjustmentForOf(values: Values): { employmentId: string | null; leaveTypeId: string | null } {
  const id = (key: string) => (typeof values[key] === 'string' && UUID.test(values[key]) ? values[key].toLowerCase() : null);
  return { employmentId: id('employee'), leaveTypeId: id('leaveType') };
}

const PARAMS = { companyId: 'company', leaveTypeId: 'leaveType', direction: 'direction', from: 'from', to: 'to', search: 'q' } as const;
type Values = Record<string, string | string[] | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A filter the address spells wrongly is dropped, never turned into an empty list. */
export function adjustmentFiltersOf(values: Values): LeaveAdjustmentFilters {
  const one = (key: keyof typeof PARAMS) => {
    const v = values[PARAMS[key]];
    return (Array.isArray(v) ? (v[0] ?? '') : (v ?? '')).trim();
  };
  const id = (v: string) => (UUID.test(v) ? v.toLowerCase() : undefined);
  const day = (v: string) => (isCalendarDate(v) ? v : undefined);
  const direction = one('direction');
  const filters: LeaveAdjustmentFilters = {
    companyId: id(one('companyId')),
    leaveTypeId: id(one('leaveTypeId')),
    direction: direction === 'add' || direction === 'deduct' ? direction : undefined,
    from: day(one('from')),
    to: day(one('to')),
    search: one('search').slice(0, 100) || undefined,
  };
  return Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
}

export function adjustmentFilterParams(filters: LeaveAdjustmentFilters): Record<string, string> {
  return Object.fromEntries(
    (Object.keys(PARAMS) as (keyof typeof PARAMS)[]).flatMap((key) => (filters[key] ? [[PARAMS[key], filters[key]]] : [])),
  );
}

/** How many filters are in use, From and To as one. The 12 months of the recent list are not a filter HR chose. */
export const adjustmentFiltersInUse = (f: LeaveAdjustmentFilters): number =>
  [f.companyId, f.leaveTypeId, f.direction, f.from ?? f.to, f.search].filter(Boolean).length;

/** The filters the list reads with: the recent list starts 12 months ago until a date is chosen; View History never does. */
export function adjustmentFiltersInForce(filters: LeaveAdjustmentFilters, view: 'recent' | 'history', today: string): LeaveAdjustmentFilters {
  return view === 'history' || filters.from || filters.to ? filters : { ...filters, from: addCalendarMonths(today, -RECENT_ADJUSTMENT_MONTHS) };
}

/** "+1.00", "−1.50": the sign says whether days were added or taken away. */
export const signedDays = (days: number): string => `${days < 0 ? '−' : '+'}${formatDays(Math.abs(days))}`;
/** A balance, "12.00" or "−1.00", with the minus of the adjustment it stands beside. */
export const balanceDays = (days: number): string => formatDays(days).replace('-', '−');
