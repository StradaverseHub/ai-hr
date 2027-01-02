import {notFound} from 'next/navigation';
import {getLocale, getTranslations} from 'next-intl/server';
import {AttendanceCloseStatus} from '@/components/attendance-close-status';
import {AttendancePayFigures} from '@/components/attendance-pay-figures';
import {AttendancePayLines, type AttendancePayDayFacts} from '@/components/attendance-pay-lines';
import {Card, PageHeader, SectionHeader, pageWideCls} from '@/components/ui';
import {breakdownDayOf} from '@/core/attendance-breakdown-read';
import {attendancePayDates, attendancePayNoDate} from '@/lib/attendance-pay-results';
import type {AttendancePaySay} from '@/lib/attendance-pay-text';
import {requireAdmin, requireModule} from '@/lib/authz';
import {formatDmy} from '@/lib/date-display';
import {formatPayPeriodMonth} from '@/lib/hr-date';
import {attendanceForEmploymentRange, attendancePayEmployee} from '@/packs/attendance/service';
import {ATTENDANCE_PAY_PATH, attendancePayFilterOf, attendancePayHref, type AttendancePaySearch} from '../filters';
import {AttendancePayRemarks, payPeriodLines} from '../list-table';
import {attendancePayScope} from '../scope';
import {AttendancePayDates} from './dates-table';
import {UnlockAttendanceButton} from './unlock-button';

/**
 * Board 77cc26d7 — one employee of Attendance Payroll Results: the totals of the list again, then each date with a result, and the
 * results of several days (a weekly or monthly allowance). A date without a result is there as well when something waits on it, when it was
 * unlocked, or when leave changed after it was closed. A date opens in the side panel with its Pay Items and where each comes from. Same guard, same filters and the same reader as the list; an employee outside the reader's companies is not found.
 */
export default async function AttendancePayrollResultsEmployeePage({params, searchParams}: {params: Promise<{employmentId: string}>; searchParams: Promise<AttendancePaySearch>}) {
  const s = await requireAdmin();
  await requireModule('attendance', s);
  const {scopeIds, nameOf} = await attendancePayScope(s);
  const [t, tClose, tDay, locale, {employmentId}, sp] = await Promise.all([getTranslations('attendance.payResults'), getTranslations('attendance.closing'), getTranslations('attendance.breakdownReview.dayType'), getLocale(), params, searchParams]);
  const say = t as unknown as AttendancePaySay, {filter, params: kept} = attendancePayFilterOf(sp, scopeIds);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employmentId)) notFound();
  const employee = await attendancePayEmployee(s, {employmentId, companyIds: filter.companyIds, payMonth: filter.payMonth, from: filter.from, to: filter.to});
  if (!employee) notFound();

  const attention = [...employee.dates].filter(([, state]) => state.status === 'pending' || state.status === 'unlocked' || state.closing > 0 || state.leaveChanged > 0).map(([date]) => date);
  const dates = employee.results.map((result) => {
    const shown = attendancePayDates([result]), has = new Set(shown.map((day) => day.date)), {covered} = result;
    return [...shown, ...attention.filter((date) => covered && date >= covered.from && date <= covered.to && !has.has(date)).map(attendancePayNoDate)].sort((a, b) => a.date < b.date ? -1 : 1);
  }), all = dates.flat().map((day) => day.date).sort();
  // The day itself (its type, shift and clock times) comes from the owner of the day, for exactly the dates shown.
  const rows = all.length ? await attendanceForEmploymentRange(s, employmentId, all[0], all[all.length - 1]) : [];
  const facts = new Map(rows.map((row): [string, AttendancePayDayFacts] => {
    const day = breakdownDayOf(row, employmentId);
    return [day.date, {dayType: tDay(day.dayType), shift: day.shiftCode,
      clock: {in: day.checkIn, out: day.checkOut, start: row.shiftStart?.slice(0, 5) ?? null, end: row.shiftEnd?.slice(0, 5) ?? null}}];
  }));
  // Unlocking is offered for the closed dates of a company where the reader may unlock.
  const unlock = new Set(employee.unlock), closed = employee.results.map((result) => {const {covered} = result; return unlock.has(result.companyId) && covered ? [...employee.dates].filter(([date, state]) => state.closed > 0 && date >= covered.from && date <= covered.to).map(([date]) => date).sort() : [];});
  const columns = ['overtime', 'allowances', 'lateEarly', 'absent', 'other'] as const;

  return (
    <div className={pageWideCls}>
      <PageHeader title={employee.name} description={[employee.employeeCode, employee.department, formatPayPeriodMonth(filter.payMonth, locale)].filter(Boolean).join(' · ')}
        back={{href: attendancePayHref(ATTENDANCE_PAY_PATH, kept), label: t('back')}} />
      {employee.results.map((result, at) => {
        const period = result.lines.filter((line) => line.date === null), company = nameOf.get(result.companyId) ?? '';
        return (
          <div key={result.companyId} className="space-y-6" data-pay-result={result.companyId}>
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pr-4"><SectionHeader className="border-b-0" title={company} subtitle={payPeriodLines(result, say).join(' · ')} />
                {unlock.has(result.companyId) && <div className="py-2 pl-4"><UnlockAttendanceButton person={{id: employmentId, name: employee.name, code: employee.employeeCode}} closed={closed[at]} /></div>}</div>
              <dl className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 lg:grid-cols-6">
                {columns.map((only) => <div key={only} className="min-w-0"><dt className="text-xs text-muted-foreground">{t(`col.${only}`)}</dt><dd className="mt-1 text-sm"><AttendancePayFigures result={result} only={only} /></dd></div>)}
                <div className="min-w-0" data-pay-status={employee.close[at]?.status ?? ''}><dt className="text-xs text-muted-foreground">{tClose('title')}</dt><dd className="mt-1 text-sm"><AttendanceCloseStatus state={employee.close[at]} to={result.covered?.to} /></dd></div>
              </dl>
              <div className="px-4 pb-4"><AttendancePayRemarks result={result} /></div>
            </Card>
            <Card className="overflow-hidden">
              <SectionHeader title={t('datesTitle')} subtitle={t('datesHint')} />
              <AttendancePayDates employmentId={employmentId} name={employee.name} dates={dates[at]} facts={facts} states={employee.dates} mayUnlock={unlock.has(result.companyId)} />
            </Card>
            {period.length > 0 && <Card className="overflow-hidden"><SectionHeader title={t('periodTitle')} subtitle={t('periodHint')} /><div className="p-4"><AttendancePayLines day={{lines: [], within: period, overtime: [], recorded: null, refusals: [], undeducted: []}} /></div></Card>}
          </div>
        );
      })}
      {(filter.from || filter.to) && <p className="text-sm text-muted-foreground">{t('filter.narrowed', {from: filter.from ? formatDmy(filter.from) : t('filter.start'), to: filter.to ? formatDmy(filter.to) : t('filter.end')})}</p>}
    </div>
  );
}
