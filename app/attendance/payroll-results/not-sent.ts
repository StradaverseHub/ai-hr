import 'server-only';

/** Board 77cc26d7 — the warning of Payroll Process and of closing a payroll: approved overtime of the month that nobody sent to
 * Payroll, for each company, with a link to the list where the reader may open it. It never stops anything. A check that fails is
 * null, which the warning says in words, so a payroll is neither blocked by it nor told that all is well. */
import {isModuleEnabled} from '@/core/entitlements';
import type {SessionContext} from '@/db/client';
import {isAdmin} from '@/lib/authz';
import type {OvertimeNotSentRow} from '@/lib/attendance-pay-results';
import {adminCompanyContextForPage} from '@/lib/scope';
import {attendancePayUnsentCompanies} from '@/packs/attendance/service';
import {ATTENDANCE_PAY_PATH, attendancePayHref} from './filters';

export async function overtimeNotSent(s: SessionContext, p: {companyIds: readonly string[]; payMonth: string; employmentIds?: readonly string[]}): Promise<OvertimeNotSentRow[] | null> {
  if (!isModuleEnabled(s, 'attendance')) return [];
  try {
    const rows = await attendancePayUnsentCompanies(s, p);
    if (!rows.length) return [];
    // Somebody who only runs payroll gets the count without a link: the page is for HR administrators of the company.
    const open = new Set(isAdmin(s) ? (await adminCompanyContextForPage(s)).scopeIds : []);
    return rows.map((row) => ({...row, href: open.has(row.companyId) ? attendancePayHref(ATTENDANCE_PAY_PATH, {month: p.payMonth, company: row.companyId, show: 'unsent'}) : null}));
  } catch (error) {
    console.error('[overtime not sent to payroll] check failed', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}
