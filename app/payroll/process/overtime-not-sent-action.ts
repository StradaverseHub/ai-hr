'use server';
import {overtimeNotSent} from '@/app/attendance/payroll-results/not-sent';
import {assertPayrollCompanies} from '@/core/payroll-company-access';
import type {OvertimeNotSentRow} from '@/lib/attendance-pay-results';
import {getSession} from '@/lib/session';
/** Board 77cc26d7 — before processing: approved overtime of the month that is in no payroll. The companies named must be ones this
 * person administers payroll for (refused and recorded otherwise). */
export async function checkOvertimeNotSent(input: {companyIds: string[]; payPeriod: string; employmentIds?: string[]}): Promise<OvertimeNotSentRow[] | null> {
  const s = await getSession(), companyIds = [...new Set((input.companyIds ?? []).filter(Boolean))], month = /^\d{4}-(0[1-9]|1[0-2])$/.test(input.payPeriod ?? '') ? input.payPeriod : null;
  await assertPayrollCompanies(s, companyIds, {surface: 'payroll_process', ...(month ? {payPeriod: month} : {})});
  return month ? overtimeNotSent(s, {companyIds, payMonth: month, employmentIds: input.employmentIds}) : [];
}
