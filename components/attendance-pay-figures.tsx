import {useTranslations} from 'next-intl';
import {attendancePayTotals, type AttendancePayFigureFacts} from '@/lib/attendance-pay-results';
import {payAmountText, payHours, type AttendancePaySay} from '@/lib/attendance-pay-text';

export type AttendancePayFigure = 'overtime' | 'allowances' | 'lateEarly' | 'absent' | 'other';
/**
 * Board 77cc26d7 — one figure of Attendance Payroll Results in words, and under it whether it is deducted, or the plain reason
 * why it cannot be given. The list, the dates of an employee and the panel of one date all say it with this one component, so a
 * date can never read one way in the list and another way when it is opened.
 */
export function AttendancePayFigures({result, only}: {result: AttendancePayFigureFacts; only: AttendancePayFigure}) {
  const say = useTranslations('attendance.payResults'), t = say as unknown as AttendancePaySay, totals = attendancePayTotals(result);
  const small = 'block text-xs text-muted-foreground', warn = 'block text-xs text-amber-800 dark:text-amber-400';
  const refused = (reasons: readonly string[]) => result.refusals.filter((refusal) => reasons.includes(refusal.reason));
  const dates = (rows: typeof result.refusals) => new Set(rows.map((row) => row.date)).size;
  const hasOvertime = totals.overtimeDays > 0;
  if (only === 'overtime') {
    const blocked = refused(['overtimeRefused']);
    return <>{hasOvertime ? <span className="tabular-nums">{say('hours', {hours: payHours(totals.overtime)})}</span> : blocked.length ? null : <span>-</span>}
      {blocked.length > 0 && <span className={warn}>{say('cannotWorkOutDays', {count: dates(blocked)})}</span>}
      {totals.overtimeAtPayroll && <span className={small}>{say('pricedByPayroll')}</span>}
      {totals.overtimeNotPaid && <span className={warn}>{say('notPaidByPayroll')}</span>}
      {totals.unsentDays > 0 && <span className={warn} data-pay-unsent={totals.unsentDays}>{say('unsentDays', {count: totals.unsentDays})}</span>}
      {totals.waitingDays > 0 && <span className={small}>{say('waitingHours', {hours: payHours(totals.waiting)})}</span>}</>;
  }
  if (only === 'allowances') {
    const waiting = result.notes.some((note) => note.kind === 'allowanceNotCalculated');
    return <><span className="tabular-nums">{totals.allowances ? payAmountText(totals.allowances, t) : waiting ? null : '-'}</span>{waiting && <span className={small}>{say('notCalculatedYet')}</span>}</>;
  }
  if (only === 'other') return totals.other.length ? <>{totals.other.map((one) => <span key={`${one.category}|${one.code}`} className="block"><span className="tabular-nums">{payAmountText(one.amount, t, one.effect)}</span>
    <span className={small}>{one.category === 'shift_premium' ? say('category.shift_premium') : one.name}</span></span>)}</> : <span>-</span>;
  // Late In, Early Out and Absent are deducted by rules that need the leave and, for late minutes, the overtime of the day.
  const hidden = refused(['leaveHidden', 'payHidden']), recorded = only === 'lateEarly' ? totals.lateIn + totals.earlyOut : totals.absentDays;
  const blocked = [...hidden, ...(only === 'lateEarly' ? refused(['leaveUnknown', 'overtimeUnsettled']) : [])];
  const deducted = only === 'lateEarly' ? totals.deducted : totals.absentDeduction ? totals.absentDeducted : null;
  return <>{recorded === 0 && !blocked.length && deducted === null && <span>-</span>}
    {only === 'lateEarly' ? <>{totals.lateIn > 0 && <span className="block">{say('lateInMinutes', {count: totals.lateIn})}</span>}{totals.earlyOut > 0 && <span className="block">{say('earlyOutMinutes', {count: totals.earlyOut})}</span>}</>
      : recorded > 0 && <span className="block">{say('days', {count: recorded})}</span>}
    {deducted !== null ? <span className={small}>{only === 'lateEarly' ? say('deductedMinutes', {count: deducted}) : totals.absentDeduction === 'policy' ? say('deductedPolicy', {count: deducted}) : say('deductedDays', {count: deducted})}</span>
      : recorded > 0 && !blocked.length && <span className={small}>{say('notDeducted')}</span>}
    {blocked.length > 0 && <span className={warn} data-pay-blocked="">{blocked.some((row) => row.date !== null) ? say('cannotWorkOutDays', {count: dates(blocked.filter((row) => row.date !== null))}) : say('cannotWorkOut')}</span>}</>;
}
