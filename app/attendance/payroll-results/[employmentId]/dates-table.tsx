import type {ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {AttendanceCloseDetails} from '@/components/attendance-close-details';
import {AttendanceCloseStatus} from '@/components/attendance-close-status';
import {AttendancePayFigures, type AttendancePayFigure} from '@/components/attendance-pay-figures';
import {AttendancePayDay, payClockText, type AttendancePayDayFacts} from '@/components/attendance-pay-lines';
import {wasClosed, type AttendanceCloseState} from '@/lib/attendance-close';
import {attendancePayOfDate, attendancePayTotals, type AttendancePayDate} from '@/lib/attendance-pay-results';
import type {AttendancePaySay} from '@/lib/attendance-pay-text';
import {formatDmy} from '@/lib/date-display';
import {AttendancePayDatePanel} from './date-panel';

/** The dates of one employee that give something to Payroll, or explain why they do not yet. Each row sums the same lines the
 * panel lists, with the rules of the month's totals. `states`: the closing status of each date that is over. A date that was closed has its
 * history in the panel, and the form to unlock it for who may do that. */
export function AttendancePayDates({employmentId, name, dates, facts, states, mayUnlock = false}: {employmentId: string; name: string; dates: readonly AttendancePayDate[]; facts: ReadonlyMap<string, AttendancePayDayFacts>; states: ReadonlyMap<string, AttendanceCloseState>; mayUnlock?: boolean}) {
  const say = useTranslations('attendance.payResults'), close = useTranslations('attendance.closing'), t = say as unknown as AttendancePaySay;
  const th = 'px-3 py-2 font-medium', td = 'px-3 py-2 align-top';
  const head: [string, string][] = [['date', say('file.date')], ['dayType', say('field.dayType')], ['clock', say('field.clock')], ['overtime', say('col.overtime')], ['allowances', say('col.allowances')], ['lateEarly', say('col.lateEarly')], ['absent', say('col.absent')], ['other', say('col.other')], ['status', close('title')]];
  if (!dates.length) return <p className="p-4 text-sm text-muted-foreground" data-pay-dates="none">{say('noDates')}</p>;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[64rem] text-left text-sm" data-pay-dates="">
        <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>{head.map(([key, label]) => <th key={key} scope="col" className={th}>{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-border">
          {dates.map((day) => {
            const fact = facts.get(day.date) ?? null, state = states.get(day.date) ?? null, own = attendancePayOfDate(day);
            const cell = (only: AttendancePayFigure): ReactNode => only === 'allowances' && !attendancePayTotals(own).allowances && day.within.length
              ? <span className="text-muted-foreground">{say('countedInPeriod')}</span> : <AttendancePayFigures result={own} only={only} />;
            return (
              <tr key={day.date} data-pay-date={day.date}>
                <td className={td}>
                  <AttendancePayDatePanel label={formatDmy(day.date)} title={say('dateTitle', {name, date: formatDmy(day.date)})} closeLabel={say('close')}>
                    <div className="space-y-6">
                      <AttendancePayDay day={day} facts={fact} state={state} />
                      {state && wasClosed(state) && <AttendanceCloseDetails employmentId={employmentId} name={name} date={day.date} closed={state.closed > 0} mayUnlock={mayUnlock} />}
                    </div>
                  </AttendancePayDatePanel>
                </td>
                <td className={td}>{fact?.dayType ?? '-'}</td>
                <td className={`${td} whitespace-nowrap tabular-nums`}>{fact ? payClockText(fact.clock, t) : say('clockNone')}</td>
                <td className={td}>{cell('overtime')}</td><td className={td}>{cell('allowances')}</td><td className={td}>{cell('lateEarly')}</td><td className={td}>{cell('absent')}</td><td className={td}>{cell('other')}</td>
                <td className={`${td} min-w-[9rem]`}><AttendanceCloseStatus state={state} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
