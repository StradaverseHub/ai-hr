/**
 * Leave > HR > Leave Management as an address: who links to it, and (board 0c66303a) what the two pages of Employee Leave Inquiry open
 * now that they are gone. Their links stand in messages, bookmarks and notes, so they keep opening the place their work moved to.
 */
import { APPLICATION_STATUS_PATH } from './leave-application-status';

export const LEAVE_MANAGEMENT_PATH = '/admin/leave-config/leave-management';

/** An employee's Leave History: of one leave type, of the calendar year of a date, or with one application open. */
export function leaveHistoryHref(employmentId: string, { type, on, open }: { type?: string; /** A date of the leave. */ on?: string; open?: string } = {}): string {
  const out = new URLSearchParams({ emp: employmentId, tab: 'history' });
  if (type) out.set('type', type);
  if (on) out.set('year', on.slice(0, 4));
  if (open) out.set('open', open);
  return `${LEAVE_MANAGEMENT_PATH}?${out.toString()}`;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** What a former address says about the employee, and nothing else of it: the new screens refuse one this administrator may not see. */
const employeeOf = ({ emp }: Record<string, string | string[] | undefined>): string | null => (typeof emp === 'string' && UUID.test(emp) ? emp : null);

/** Employee Balances (/leave/employee-balances) opens Leave Management, on the same employee. */
export function formerBalancesHref(sp: Record<string, string | string[] | undefined>): string {
  const emp = employeeOf(sp);
  return emp ? `${LEAVE_MANAGEMENT_PATH}?${new URLSearchParams({ emp }).toString()}` : LEAVE_MANAGEMENT_PATH;
}
/** Employee Leave Record (/leave/employee-records) opens the same employee's Leave History; without one, Application History. */
export function formerRecordsHref(sp: Record<string, string | string[] | undefined>): string {
  const emp = employeeOf(sp);
  return emp ? leaveHistoryHref(emp) : APPLICATION_STATUS_PATH;
}
