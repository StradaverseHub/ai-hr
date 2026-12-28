import 'server-only';
import { getTranslations } from 'next-intl/server';
import { AttendanceDeductionSettingError, type AttendanceDeductionInput } from '@/packs/attendance/service';

/** 9f9e4adb — the Payroll Deduction, Absent Deduction and start date fields of components/schedule-payroll-deduction.tsx, or null
 * when this submission did not carry the cards. The marker is read by VALUE, so an unticked box then means off. Only read here:
 * the service judges every value, whoever posted it. */
export function readPayrollDeductionFields(fd: FormData): Omit<AttendanceDeductionInput, 'ruleId'> | null {
  if (fd.get('payrollDeductionEditor') !== '1') return null;
  const text = (key: string) => String(fd.get(key) ?? '').trim();
  return {
    expectedRevisionId: text('payrollDeductionRevision') || null,
    minutesComponentId: text('payrollDeductionItem') || null,
    minutesMethod: text('payrollDeductionMethod') || null,
    deductAbsent: fd.get('payrollDeductionAbsent') === 'on',
    absentComponentId: text('payrollDeductionAbsentItem') || null,
    effectiveFrom: text('payrollDeductionFrom'),
  };
}

/** A refused save in the reader's language, naming the Pay Item. Any other error is unchanged. */
export async function payrollDeductionSaveError(e: unknown): Promise<unknown> {
  if (!(e instanceof AttendanceDeductionSettingError)) return e;
  const t = await getTranslations('attendancePayrollDeduction.errors');
  const problem = e.problem;
  if (problem.field === 'form') return new Error(t(problem.reason));
  if (problem.field === 'method' || problem.field === 'effectiveFrom')
    return new Error(t(problem.field === 'method' ? 'method' : problem.reason === 'past' ? 'datePast' : 'dateInvalid'));
  if (problem.reason === 'required') return new Error(t('absentRequired'));
  if (problem.reason === 'noAmount') return new Error(t(problem.field === 'minutes' ? 'noAmountMinutes' : 'noAmountAbsent', { item: problem.item ?? '' }));
  return new Error(t(problem.reason, { item: problem.item ?? '' }));
}
