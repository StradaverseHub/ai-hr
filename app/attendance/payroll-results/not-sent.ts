import 'server-only';

/** Board 77cc26d7 — the warning of Payroll Process and of closing a payroll: approved overtime of the month that nobody sent to
 * Payroll, for each company, with a link to the list where the reader may open it. It never stops anything. A check that fails, or
 * that this person cannot make, is null, which the warning says in words: a payroll is never told that all is well on a guess. */
import {isModuleEnabled} from '@/core/entitlements';
import type {SessionContext} from '@/db/client';
import {isAdmin} from '@/lib/authz';
import type {OvertimeNotSentRow} from '@/lib/attendance-pay-results';
import {attendancePayUnsentCompanies} from '@/packs/attendance/service';
import {ATTENDANCE_PAY_PATH, attendancePayHref} from './filters';
import {attendancePayCompanies} from './scope';

export async function overtimeNotSent(s: SessionContext, p: {companyIds: readonly string[]; payMonth: string; employmentIds?: readonly string[]}): Promise<OvertimeNotSentRow[] | null> {
  if (!isModuleEnabled(s, 'attendance') || !p.companyIds.length) return [];
  try {
    // The cut-off days of a company are read only by its HR Admins. Somebody who only runs its payroll would be answered for the
    // calendar month, so for them the check is not made, also when they are HR in another company.
    if (!isAdmin(s)) return null;
    const {own, scopeIds} = await attendancePayCompanies(s), covered = new Set(own.map((company) => company.id));
    if (p.companyIds.some((id) => !covered.has(id))) return null;
    const open = new Set(scopeIds);
    return (await attendancePayUnsentCompanies(s, p))?.map((row) => ({...row, href: open.has(row.companyId) ? attendancePayHref(ATTENDANCE_PAY_PATH, {month: p.payMonth, company: row.companyId, show: 'unsent'}) : null})) ?? null;
  } catch (error) {
    console.error('[overtime not sent to payroll] check failed', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}
