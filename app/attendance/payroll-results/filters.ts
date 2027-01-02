/** Board 77cc26d7 — the one reading of the address of Attendance Payroll Results, for its list, one employee and the download. */
import {CLOSE_STATUSES, type CloseStatus} from '@/lib/attendance-close';
import {isCalendarDate} from '@/lib/calendar-date';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {addMonths} from '@/lib/roster-month';

export type AttendancePaySearch = {month?: string; company?: string; department?: string; q?: string; from?: string; to?: string; show?: string; status?: string};
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ATTENDANCE_PAY_PATH = '/attendance/payroll-results';

/** A value outside the reader's companies, or one that is not a month, a date or an identifier, is left out, never widened. */
export function attendancePayFilterOf(sp: AttendancePaySearch, scopeIds: readonly string[]) {
  const current = todayInKualaLumpur().slice(0, 7), payMonth = sp.month && MONTH.test(sp.month) ? sp.month : current;
  const companyId = sp.company && scopeIds.includes(sp.company) ? sp.company : undefined;
  const departmentId = sp.department && UUID.test(sp.department) ? sp.department : undefined, q = (sp.q ?? '').trim().slice(0, 100) || undefined;
  const date = (value?: string) => value && isCalendarDate(value) ? value : undefined, from = date(sp.from), to = date(sp.to), inverted = !!from && !!to && to < from;
  const dates = inverted ? {} : {...(from ? {from} : {}), ...(to ? {to} : {})}, unsentOnly = sp.show === 'unsent';
  const status: CloseStatus | undefined = CLOSE_STATUSES.find((one) => one === sp.status);
  return {
    companyId, inverted, filter: {companyIds: companyId ? [companyId] : [...scopeIds], payMonth, ...dates, ...(departmentId ? {departmentId} : {}), ...(q ? {q} : {}), ...(unsentOnly ? {unsentOnly} : {}), ...(status ? {status} : {})},
    /** The same filters for a link, without what is already the default. */
    params: {...(payMonth !== current ? {month: payMonth} : {}), ...(companyId ? {company: companyId} : {}), ...(departmentId ? {department: departmentId} : {}), ...(q ? {q} : {}), ...dates, ...(unsentOnly ? {show: 'unsent'} : {}), ...(status ? {status} : {})} as Record<string, string>,
    /** The payroll months on offer: the next one, whose cut-off may already hold today, and a year back. */
    payMonths: [...new Set([...Array.from({length: 14}, (_, at) => addMonths(current, 1 - at)), payMonth])].sort().reverse(),
  };
}
export const attendancePayHref = (path: string, params: Record<string, string>) => {const query = new URLSearchParams(params).toString(); return query ? `${path}?${query}` : path;};
