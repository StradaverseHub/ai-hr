import Link from 'next/link';
import {useLocale, useTranslations} from 'next-intl';
import {AttendanceCloseStatus} from '@/components/attendance-close-status';
import {AttendancePayFigures} from '@/components/attendance-pay-figures';
import type {AttendanceCloseState} from '@/lib/attendance-close';
import type {AttendancePayResult} from '@/lib/attendance-pay-results';
import {payNoteText, payPeriodText, payRefusalTexts, type AttendancePaySay} from '@/lib/attendance-pay-text';
import {formatPayPeriodMonth} from '@/lib/hr-date';
import {CloseTick, CloseTickPage} from './close-ticks';

export type AttendancePayTableRow = {employmentId: string; name: string; employeeCode: string | null; department: string | null; href: string; /** Can be chosen for closing or unlocking. */ tick?: boolean; results: {company: string; result: AttendancePayResult; state: AttendanceCloseState | null}[]};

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

/** The reasons and remarks of a result, in full sentences. */
export function AttendancePayRemarks({result}: {result: AttendancePayResult}) {
  const say = useTranslations('attendance.payResults'), locale = useLocale(), t = say as unknown as AttendancePaySay;
  const reasons = payRefusalTexts(result.refusals, t), notes = result.notes.map((note) => payNoteText(note, result, {t, locale}));
  return reasons.length || notes.length ? <ul className="space-y-0.5 text-xs text-muted-foreground" data-pay-remarks="">
    {reasons.map((text) => <li key={text} className="text-amber-800 dark:text-amber-400">{text}</li>)}{notes.map((text) => <li key={text}>{text}</li>)}</ul> : null;
}

/**
 * Board 77cc26d7 — one page of Attendance Payroll Results. Somebody who moved company in the month has one line for each
 * company, because each company's payroll pays its own days. The reasons and remarks of a line stand below it over the whole width, so that
 * the closing status is in sight beside the figures on a desktop. Nothing opens inside the table, so a row never moves. `ticks`: with a box to
 * choose each employee for closing or unlocking, once for somebody with two lines; the table then stands inside <AttendanceClosing>.
 */
export function AttendancePayTable({rows, showCompany, ticks = false}: {rows: readonly AttendancePayTableRow[]; showCompany: boolean; ticks?: boolean}) {
  const say = useTranslations('attendance.payResults'), close = useTranslations('attendance.closing'), locale = useLocale(), t = say as unknown as AttendancePaySay;
  const th = 'px-2 py-2 font-medium', td = 'px-2 py-3 align-top', uniform = samePeriods(rows), first = rows.flatMap((row) => row.results)[0]?.result;
  return (
    <>
      {uniform && first && <p className="px-4 pb-3 text-xs text-muted-foreground" data-pay-periods="">{[...payPeriodLines(first, t), t('periodAllowance', {month: formatPayPeriodMonth(first.payMonth, locale)})].join(' · ')}</p>}
      <div className="relative overflow-x-auto border-t border-border">
        <table className="w-full min-w-[60rem] text-left text-sm" data-pay-table="">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              {ticks && <th scope="col" className="w-8 py-2 pl-4"><CloseTickPage rows={rows.filter((row) => row.tick).map((row) => ({id: row.employmentId, name: row.name}))} /></th>}
              <th scope="col" className={`${th} ${ticks ? '' : 'pl-4'}`}>{say('col.employee')}</th><th scope="col" className={th}>{say('col.department')}</th>
              <th scope="col" className={th}>{say('col.overtime')}</th><th scope="col" className={th}>{say('col.allowances')}</th><th scope="col" className={th}>{say('col.lateEarly')}</th>
              <th scope="col" className={th}>{say('col.absent')}</th><th scope="col" className={th}>{say('col.other')}</th><th scope="col" className={`${th} pr-4`}>{close('title')}</th>
            </tr>
          </thead>
          {rows.flatMap((row) => row.results.map(({company, result, state}, at) => {
            const remarks = result.refusals.length > 0 || result.notes.length > 0;
            return (
              <tbody key={`${row.employmentId}|${result.companyId}`} className="border-t border-border hover:bg-muted/40" data-pay-row={row.employmentId}>
                <tr>
                  {ticks && <td className="py-3 pl-4 align-top" data-pay-tick="">{at === 0 && row.tick && <CloseTick id={row.employmentId} name={row.name} />}</td>}
                  <td className={`${td} ${ticks ? '' : 'pl-4'}`}><Link href={row.href} className="font-medium text-primary hover:underline">{row.name}</Link><span className="block text-xs text-muted-foreground">{row.employeeCode ?? '-'}</span>
                    {showCompany && <span className="block text-xs text-muted-foreground" data-pay-company="">{company}</span>}
                    {!uniform && payPeriodLines(result, t).map((text) => <span key={text} className="block text-xs text-muted-foreground" data-pay-periods="">{text}</span>)}</td>
                  <td className={td}>{row.department ?? '-'}</td>
                  <td className={td}><AttendancePayFigures result={result} only="overtime" /></td>
                  <td className={td}><AttendancePayFigures result={result} only="allowances" /></td>
                  <td className={td}><AttendancePayFigures result={result} only="lateEarly" /></td>
                  <td className={td}><AttendancePayFigures result={result} only="absent" /></td>
                  <td className={td}><AttendancePayFigures result={result} only="other" /></td>
                  <td className={`${td} min-w-[9rem] pr-4`} data-pay-status={state?.status ?? ''}><AttendanceCloseStatus state={state} to={result.covered?.to} /></td>
                </tr>
                {remarks && <tr>{ticks && <td />}<td colSpan={8} className={`${ticks ? 'px-2' : 'px-4'} pb-3 align-top`}><span className="sr-only">{say('col.remarks')}</span><AttendancePayRemarks result={result} /></td></tr>}
              </tbody>
            );
          }))}
        </table>
      </div>
    </>
  );
}
