import {notFound} from 'next/navigation';
import {getLocale, getTranslations} from 'next-intl/server';
import {AttendancePayLines, type AttendancePayDayFacts} from '@/components/attendance-pay-lines';
import {Card, PageHeader, SectionHeader, pageWideCls} from '@/components/ui';
import {readAttendanceBreakdown} from '@/core/attendance-breakdown-read';
import {listCompanies} from '@/core/read';
import {attendancePayDates} from '@/lib/attendance-pay-results';
import type {AttendancePaySay} from '@/lib/attendance-pay-text';
import {requireModule} from '@/lib/authz';
import {formatDmy} from '@/lib/date-display';
import {formatPayPeriodMonth} from '@/lib/hr-date';
import {scopedAdmin} from '@/lib/scope';
import {attendanceForEmploymentRange, attendancePayEmployee} from '@/packs/attendance/service';
import {ATTENDANCE_PAY_PATH, attendancePayFilterOf, attendancePayHref, type AttendancePaySearch} from '../filters';
import {AttendancePayFigures, AttendancePayRemarks, payPeriodLines} from '../list-table';
import {AttendancePayDates} from './dates-table';

/**
 * Board 77cc26d7 — one employee of Attendance Payroll Results: the totals of the list again, then each date with a result, and the
 * results of several days (a weekly or monthly allowance). A date opens in the side panel with its Pay Items and where each comes
 * from. Same guard, same filters and the same reader as the list; an employee outside the reader's companies is not found.
 */
export default async function AttendancePayrollResultsEmployeePage({params, searchParams}: {params: Promise<{employmentId: string}>; searchParams: Promise<AttendancePaySearch>}) {
  const {s, scopeIds} = await scopedAdmin();
  await requireModule('attendance', s);
  const [t, tDay, locale, {employmentId}, sp] = await Promise.all([getTranslations('attendance.payResults'), getTranslations('attendance.breakdownReview.dayType'), getLocale(), params, searchParams]);
  const say = t as unknown as AttendancePaySay, {filter, params: kept} = attendancePayFilterOf(sp, scopeIds);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employmentId)) notFound();
  const [employee, companies] = await Promise.all([
    attendancePayEmployee(s, {employmentId, companyIds: filter.companyIds, payMonth: filter.payMonth, from: filter.from, to: filter.to}), listCompanies(s, {adminOnly: true}),
  ]);
  if (!employee) notFound();

  const dates = employee.results.map((result) => attendancePayDates([result])), all = dates.flat().map((day) => day.date).sort();
  // The day itself (its type, shift and clock times) comes from the owner of the day, for exactly the dates shown.
  const rows = all.length ? await attendanceForEmploymentRange(s, employmentId, all[0], all[all.length - 1]) : [];
  const review = rows.length ? (await readAttendanceBreakdown(s, employmentId, rows, all[0], all[all.length - 1])).days : [];
  const facts = new Map(review.map((day): [string, AttendancePayDayFacts] => [day.date, {dayType: tDay(day.dayType), shift: day.shiftCode,
    clock: {in: day.checkIn, out: day.checkOut, start: day.row.shiftStart?.slice(0, 5) ?? null, end: day.row.shiftEnd?.slice(0, 5) ?? null}}]));
  const columns = ['overtime', 'allowances', 'lateEarly', 'absent', 'other'] as const;

  return (
    <div className={pageWideCls}>
      <PageHeader title={employee.name} description={[employee.employeeCode, employee.department, formatPayPeriodMonth(filter.payMonth, locale)].filter(Boolean).join(' · ')}
        back={{href: attendancePayHref(ATTENDANCE_PAY_PATH, kept), label: t('back')}} />
      {employee.results.map((result, at) => {
        const period = result.lines.filter((line) => line.date === null), company = companies.find((one) => one.id === result.companyId)?.name ?? '';
        return (
          <div key={result.companyId} className="space-y-6" data-pay-result={result.companyId}>
            <Card className="overflow-hidden">
              <SectionHeader title={company} subtitle={payPeriodLines(result, say).join(' · ')} />
              <dl className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 lg:grid-cols-5">
                {columns.map((only) => <div key={only} className="min-w-0"><dt className="text-xs text-muted-foreground">{t(`col.${only}`)}</dt><dd className="mt-1 text-sm"><AttendancePayFigures result={result} only={only} /></dd></div>)}
              </dl>
              <div className="px-4 pb-4"><AttendancePayRemarks result={result} /></div>
            </Card>
            <Card className="overflow-hidden">
              <SectionHeader title={t('datesTitle')} subtitle={t('datesHint')} />
              <AttendancePayDates name={employee.name} result={result} dates={dates[at]} facts={facts} />
            </Card>
            {period.length > 0 && <Card className="overflow-hidden"><SectionHeader title={t('periodTitle')} subtitle={t('periodHint')} /><div className="p-4"><AttendancePayLines day={{lines: [], within: period, overtime: [], refusals: []}} /></div></Card>}
          </div>
        );
      })}
      {(filter.from || filter.to) && <p className="text-sm text-muted-foreground">{t('filter.narrowed', {from: filter.from ? formatDmy(filter.from) : t('filter.start'), to: filter.to ? formatDmy(filter.to) : t('filter.end')})}</p>}
    </div>
  );
}
