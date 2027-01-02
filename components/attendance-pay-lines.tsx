import {useLocale, useTranslations} from 'next-intl';
import {AttendanceCloseStatus} from '@/components/attendance-close-status';
import {DayField} from '@/components/attendance-day-parts';
import {AttendancePayFigures} from '@/components/attendance-pay-figures';
import type {AttendanceCloseState} from '@/lib/attendance-close';
import {attendancePayOfDate, type AttendancePayDate, type AttendancePayLine, type AttendancePayOvertimeDay} from '@/lib/attendance-pay-results';
import {payCategoryText, payHours, payItemText, payOvertimeStateText, payPeriodText, payPostingText, payRefusalTexts, payResultText, paySourceText, payUndeductedText,
  type AttendancePayClock, type AttendancePaySay} from '@/lib/attendance-pay-text';

/** What attendance recorded on a date, read from the owner of the day (never decided here). */
export type AttendancePayDayFacts = {dayType: string | null; shift: string | null; clock: AttendancePayClock};
type Shown = Pick<AttendancePayDate, 'lines' | 'overtime' | 'recorded' | 'refusals' | 'undeducted' | 'within'>;
const NONE: Shown = {lines: [], overtime: [], recorded: null, refusals: [], undeducted: [], within: []};

/**
 * Board 77cc26d7 — what attendance gives to Payroll on one date: one line per Pay Item, with its quantity or amount and where
 * it comes from. Attendance Payroll Results, the day on the employee's Attendance screen and Attendance Breakdown all draw this
 * one table from the one reader (attendancePayResultsTx), so the three can never disagree. Lateness, leaving early or an absence
 * that is not deducted has no line: it stands above the table, in the words of the list, with the reason where the result has one.
 *
 * It decides nothing and opens nothing. The table scrolls sideways in its own box on a narrow screen, never the page.
 */
export function AttendancePayLines({day, clock}: {day: Shown | null; clock?: AttendancePayClock | null}) {
  const say = useTranslations('attendance.payResults'), locale = useLocale();
  const t = say as unknown as AttendancePaySay, shownDay = day ?? NONE, {lines, overtime, recorded, refusals, within} = shownDay;
  const states = overtime.flatMap((one: AttendancePayOvertimeDay) => one.state === 'refused' ? [] : payOvertimeStateText(one, t) ?? []);
  const reasons = payRefusalTexts(refusals, t);
  const shown: {line: AttendancePayLine; period: boolean}[] = [...lines.map((line) => ({line, period: false})), ...within.map((line) => ({line, period: true}))];
  const has = (category: AttendancePayLine['category']) => lines.some((line) => line.category === category);
  const undeducted = ([['lateEarly', !!recorded && (recorded.lateIn > 0 || recorded.earlyOut > 0) && !has('late_early')], ['absent', !!recorded?.absent && !has('absent')]] as const).flatMap(([only, shownHere]) => shownHere ? [only] : []);
  if (!shown.length && !states.length && !reasons.length && !undeducted.length) return <p className="text-sm text-muted-foreground" data-pay-lines="none">{say('dailyNone')}</p>;
  const th = 'px-3 py-2 font-medium', td = 'px-3 py-2 align-top';
  return (
    <div className="space-y-3" data-pay-lines="">
      {reasons.map((reason) => <p key={reason} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200" data-pay-refusal="">{reason}</p>)}
      {states.map((state) => <p key={state} className="text-sm text-muted-foreground" data-pay-overtime-state="">{state}</p>)}
      {undeducted.length > 0 && <div className="space-y-2" data-pay-undeducted="">
        <dl className="grid gap-4 sm:grid-cols-3">{undeducted.map((only) => <div key={only} className="min-w-0"><dt className="text-xs text-muted-foreground">{say(`col.${only}`)}</dt><dd className="mt-1 text-sm"><AttendancePayFigures result={attendancePayOfDate(shownDay)} only={only} /></dd></div>)}</dl>
        {shownDay.undeducted.map((why) => <p key={why.kind} className="text-xs text-muted-foreground">{payUndeductedText(why, {t, locale})}</p>)}
      </div>}
      {shown.length > 0 && (
        <div className="relative overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[42rem] text-left text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className={th}>{say('table.category')}</th><th scope="col" className={th}>{say('table.payItem')}</th><th scope="col" className={th}>{say('table.inputType')}</th>
                <th scope="col" className={`${th} text-right`}>{say('table.result')}</th><th scope="col" className={th}>{say('table.unit')}</th><th scope="col" className={th}>{say('table.source')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shown.map(({line, period}) => {
                const item = payItemText(line, t), result = payResultText(line, t);
                return (
                  <tr key={line.key} data-pay-line={line.category}>
                    <td className={td}>{payCategoryText(line, t)}</td>
                    <td className={td}><span className={item.code ? 'font-medium' : 'text-muted-foreground'}>{item.name}</span>{item.code && <span className="block text-xs text-muted-foreground">{item.code}</span>}</td>
                    <td className={td}>{result.inputType}</td>
                    <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{result.result}{result.amount && <span className="block text-xs text-muted-foreground">{result.amount}</span>}</td>
                    <td className={td}>{result.unit ?? '-'}</td>
                    <td className={`${td} text-muted-foreground`}>
                      {paySourceText(line, {t}, clock).map((text) => <span key={text} className="block">{text}</span>)}
                      {period && <span className="block text-xs">{payPeriodText({start: line.periodFrom, end: line.periodTo}, t)}</span>}
                      <span className="block text-xs" data-pay-posting={line.posting.state}>{payPostingText(line.posting, {t, locale})}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The clock times of a date: '22:00 to 06:00 the next day' for a shift that runs past midnight. */
export function payClockText(clock: AttendancePayClock, t: AttendancePaySay): string {
  if (!clock.in) return t('clockNone');
  if (!clock.out) return t('clockInOnly', {in: clock.in});
  return t(clock.out < clock.in ? 'clockNextDay' : 'clock', {in: clock.in, out: clock.out});
}

/** One date opened from Attendance Payroll Results: the facts of the day with its closing status, then its table. */
export function AttendancePayDay({day, facts, state}: {day: AttendancePayDate; facts: AttendancePayDayFacts | null; state: AttendanceCloseState | null}) {
  const say = useTranslations('attendance.payResults'), close = useTranslations('attendance.closing'), t = say as unknown as AttendancePaySay;
  const counted = day.overtime.filter((one) => one.state === 'counted' && one.minutes);
  return (
    <div className="space-y-4" data-pay-day={day.date}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <DayField label={say('field.dayType')} value={facts?.dayType ? facts.shift ? say('dayShift', {dayType: facts.dayType, shift: facts.shift}) : facts.dayType : '-'} />
        <DayField label={say('field.clock')} value={facts ? payClockText(facts.clock, t) : say('clockNone')} />
        <DayField label={close('title')} value={<AttendanceCloseStatus state={state} />} />
        <DayField label={say('field.overtime')} value={counted.length ? counted.map((one) => say('hours', {hours: payHours(one.minutes!)})).join(', ') : '-'} />
      </div>
      <AttendancePayLines day={day} clock={facts?.clock} />
      <p className="text-xs text-muted-foreground">{say('dailySame')}</p>
    </div>
  );
}
