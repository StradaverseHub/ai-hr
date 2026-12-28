/**
 * 939767d3 — the address of HR's list of Replacement Credits: which filters it holds, and which page. An address from before
 * (employee, status, from, to) still opens the same list. The panel's own filters are never here: they can name an employee.
 */
import { isUuid } from './audit-fields';
import { isCalendarDate } from './calendar-date';
import { REPLACEMENT_CREDIT_HREF } from './leave-credit-grant';
import { CREDIT_REGISTER_STATUSES, type CreditRegisterStatus } from './leave-credit-register';

export type CreditListFilters = { employee?: string; status?: CreditRegisterStatus; from?: string; to?: string };

/** What an address asks for. A value that is no status, date or id is no filter. */
export function creditListFilters(address: { employee?: string; status?: string; from?: string; to?: string }): CreditListFilters {
  const date = (value?: string) => (value && isCalendarDate(value) ? value : undefined);
  return {
    employee: isUuid(address.employee) ? address.employee : undefined,
    status: CREDIT_REGISTER_STATUSES.find((status) => status === address.status),
    from: date(address.from),
    to: date(address.to),
  };
}

export function creditListHref(filters: CreditListFilters, page = 1): string {
  const query = new URLSearchParams();
  for (const name of ['employee', 'status', 'from', 'to'] as const) {
    const value = filters[name];
    if (value) query.set(name, value);
  }
  if (page > 1) query.set('page', String(page));
  return query.size > 0 ? `${REPLACEMENT_CREDIT_HREF}?${query}` : REPLACEMENT_CREDIT_HREF;
}

/** A date being typed ("0202") is not one to ask about yet. */
export const askableDate = (value: string) => value === '' || (isCalendarDate(value) && value >= '1950-01-01');
export const datesReversed = (from: string, to: string) => from !== '' && to !== '' && to < from;
