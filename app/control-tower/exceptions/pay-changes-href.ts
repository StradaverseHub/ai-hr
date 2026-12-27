/** Where a month's unusual net pay changes are decided: a section of Exceptions (./pay-changes.tsx). With no month, the
 * newest one that still has a change to decide. Pure. */
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
export const PAY_CHANGES_ID = 'pay-changes';
export const isPayMonth = (value: unknown): value is string => typeof value === 'string' && PERIOD.test(value);
export function payChangesHref(period?: unknown, result: Readonly<Record<string, string>> = {}): string {
  const query = new URLSearchParams({ ...(isPayMonth(period) ? { payMonth: period } : {}), ...result });
  return `/control-tower/exceptions${query.size ? `?${query}` : ''}#${PAY_CHANGES_ID}`;
}
