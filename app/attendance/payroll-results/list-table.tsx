import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import {attendancePayTotals, type AttendancePayResult} from '@/lib/attendance-pay-results';
import {payAmountText, payHours, payNoteText, payPeriodText, payRefusalTexts, type AttendancePaySay} from '@/lib/attendance-pay-text';
import {formatPayPeriodMonth} from '@/lib/hr-date';

export type AttendancePayTableRow = {employmentId: string; name: string; employeeCode: string | null; department: string | null; href: string; results: {company: string; result: AttendancePayResult}[]};

/** One period line for each date range of a result: the same dates for overtime and attendance are said once. */
export function payPeriodLines(result: AttendancePayResult, t: AttendancePaySay): string[] {
  const {overtime, attendance, leave} = result.periods, same = overtime.start === attendance.start && overtime.end === attendance.end;
  return [...(same ? [t('periodBoth', {period: payPeriodText(overtime, t)})] : [t('periodOvertime', {period: payPeriodText(overtime, t)}), t('periodAttendance', {period: payPeriodText(attendance, t)})]),
    ...(leave && (leave.start !== attendance.start || leave.end !== attendance.end) ? [t('periodLeave', {period: payPeriodText(leave, t)})] : [])];
}
const samePeriods = (rows: readonly AttendancePayTableRow[]) => {
  const all = rows.flatMap((row) => row.results.map(({result}) => JSON.stringify(result.periods)));
  return all.length > 0 && new Set(all).size === 1;
};

/** The figures of one result, and under each the plain reason where it cannot be given. */
export function AttendancePayFigures({result, only}: {result: AttendancePayResult; only: 'overtime' | 'allowances' | 'lateEarly' | 'absent' | 'other'}) {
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

/** The reasons and remarks of a result, in full sentences. */
export function AttendancePayRemarks({result}: {result: AttendancePayResult}) {
  const say = useTranslations('attendance.payResults'), locale = useLocale(), t = say as unknown as AttendancePaySay;
  const reasons = payRefusalTexts(result.refusals, t), notes = result.notes.map((note) => payNoteText(note, result, {t, locale}));
  return reasons.length || notes.length ? <ul className="space-y-0.5 text-xs text-muted-foreground" data-pay-remarks="">
    {reasons.map((text) => <li key={text} className="text-amber-800 dark:text-amber-400">{text}</li>)}{notes.map((text) => <li key={text}>{text}</li>)}</ul> : null;
}

/**
 * Board 77cc26d7 — one page of Attendance Payroll Results. Somebody who moved company in the month has one line for each
 * company, because each company's payroll pays its own days. Nothing opens inside the table, so a row never moves.
 */
export function AttendancePayTable({rows, showCompany}: {rows: readonly AttendancePayTableRow[]; showCompany: boolean}) {
  const say = useTranslations('attendance.payResults'), locale = useLocale(), t = say as unknown as AttendancePaySay;
  const th = 'px-2 py-2 font-medium', td = 'px-2 py-3 align-top', uniform = samePeriods(rows), first = rows.flatMap((row) => row.results)[0]?.result;
  return (
    <>
      {uniform && first && <p className="px-4 pb-3 text-xs text-muted-foreground" data-pay-periods="">{[...payPeriodLines(first, t), t('periodAllowance', {month: formatPayPeriodMonth(first.payMonth, locale)})].join(' · ')}</p>}
      <div className="relative overflow-x-auto border-t border-border">
        <table className="w-full min-w-[60rem] text-left text-sm" data-pay-table="">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={`${th} pl-4`}>{say('col.employee')}</th>{showCompany && <th scope="col" className={th}>{say('col.company')}</th>}<th scope="col" className={th}>{say('col.department')}</th>
              <th scope="col" className={th}>{say('col.overtime')}</th><th scope="col" className={th}>{say('col.allowances')}</th><th scope="col" className={th}>{say('col.lateEarly')}</th>
              <th scope="col" className={th}>{say('col.absent')}</th><th scope="col" className={th}>{say('col.other')}</th><th scope="col" className={`${th} pr-4`}>{say('col.remarks')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.flatMap((row) => row.results.map(({company, result}) => (
              <tr key={`${row.employmentId}|${result.companyId}`} className="hover:bg-muted/40" data-pay-row={row.employmentId}>
                <td className={`${td} pl-4`}><Link href={row.href} className="font-medium text-primary hover:underline">{row.name}</Link><span className="block text-xs text-muted-foreground">{row.employeeCode ?? '-'}</span>
                  {!uniform && payPeriodLines(result, t).map((text) => <span key={text} className="block text-xs text-muted-foreground" data-pay-periods="">{text}</span>)}</td>
                {showCompany && <td className={td}>{company}</td>}
                <td className={td}>{row.department ?? '-'}</td>
                <td className={td}><AttendancePayFigures result={result} only="overtime" /></td>
                <td className={td}><AttendancePayFigures result={result} only="allowances" /></td>
                <td className={td}><AttendancePayFigures result={result} only="lateEarly" /></td>
                <td className={td}><AttendancePayFigures result={result} only="absent" /></td>
                <td className={td}><AttendancePayFigures result={result} only="other" /></td>
                <td className={`${td} min-w-[12rem] pr-4`}><AttendancePayRemarks result={result} /></td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </>
  );
}
