/**
 * 73772a36 — the Leave Management workspace's URL contract. Pure (no React, no db) so the page and the tests
 * read the same rules.
 *
 * The tab is NAVIGATION STATE, not authority: an unknown or repeated `tab` falls back to the first tab
 * rather than failing the page, because a stale bookmark should still open the workspace. The employee
 * (`emp`) is NOT handled here: it goes through the leave inquiry snapshot, which refuses an employee
 * outside the administrator's companies.
 */
import { WORKFORCE_PICKER_KEYS } from './leave-inquiry-picker';
import { INQUIRY_PICKER_KEYS } from './inquiry-picker-context';

export const LEAVE_MANAGEMENT_HREF = '/admin/leave-config/leave-management';
export const LEAVE_MANAGEMENT_TABS = ['entitlement', 'taken', 'history', 'adjustments'] as const;
export type LeaveManagementTab = (typeof LEAVE_MANAGEMENT_TABS)[number];

export function parseLeaveManagementTab(value: string | string[] | undefined): LeaveManagementTab {
  return typeof value === 'string' && (LEAVE_MANAGEMENT_TABS as readonly string[]).includes(value)
    ? (value as LeaveManagementTab)
    : 'entitlement';
}

/** Every picker key the workspace keeps in its URL (the inquiry five plus Position, Job Grade and Sort). */
export const LEAVE_MANAGEMENT_PICKER_KEYS = [...INQUIRY_PICKER_KEYS, ...WORKFORCE_PICKER_KEYS] as const;

/**
 * The workspace URL for one tab: the selected employee and the picker context ride along, nothing else.
 * Used by the tab strip, so changing tab keeps the person and the list exactly as they were.
 */
export function leaveManagementHref(
  params: Record<string, string | string[] | undefined>,
  over: { emp?: string | null; tab?: LeaveManagementTab },
): string {
  const qs = new URLSearchParams();
  for (const key of LEAVE_MANAGEMENT_PICKER_KEYS) {
    const value = params[key];
    if (typeof value === 'string' && value) qs.set(key, value);
  }
  const emp = over.emp === undefined ? params.emp : over.emp;
  if (typeof emp === 'string' && emp) qs.set('emp', emp);
  if (over.tab && over.tab !== 'entitlement') qs.set('tab', over.tab);
  const query = qs.toString();
  return query ? `${LEAVE_MANAGEMENT_HREF}?${query}` : LEAVE_MANAGEMENT_HREF;
}
