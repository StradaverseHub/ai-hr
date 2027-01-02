import { getLocale, getTranslations } from 'next-intl/server';
import { AttendanceWorkflowProgress } from '@/components/attendance-workflow-progress';
import { overtimeDeductionRuleText } from '@/components/overtime-deduction-text';
import { LeaveAttachmentCell } from '@/components/leave/leave-request-cells';
import { EmployeeCode } from '@/components/ui';
import { approvalRowDomId } from '@/lib/approvals-focus';
import { formatDmy } from '@/lib/date-display';
import { dayUsedText } from '@/lib/day-type-text';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import type { listAttendanceCorrections, PlanOtDay } from '@/packs/attendance/service';
import { BulkGroupActions, BulkGroupSelectAll, BulkRowCheckbox } from './bulk-selection';

/**
 * Board 9f7e15ef, stage 2 — one card for one overtime application with several dates.
 *
 * ONLY WHAT THE READER WAS GIVEN. The card is drawn from the rows the approvals list already returned to this reader, grouped by
 * application. It never reads the application itself: a date the reader may not see is not in the count, the period or the total,
 * and nothing on the card says that it exists. One visible date is an ordinary row of the table.
 *
 * Each date keeps its own decision. Ticking and deciding go through the same selection and the same bulk action as every other
 * request on the page, which checks every date on its own.
 */
type Correction = Awaited<ReturnType<typeof listAttendanceCorrections>>[number];

/** The applications with more than one date among these rows, each in date order, and every other row in its own order. */
export function overtimeApplicationGroups<R extends { id: string; overtimeApplicationId: string | null; attendanceDate: string }>(rows: readonly R[]): { applications: R[][]; others: R[] } {
  const byApplication = new Map<string, R[]>();
  for (const row of rows) if (row.overtimeApplicationId) byApplication.set(row.overtimeApplicationId, [...(byApplication.get(row.overtimeApplicationId) ?? []), row]);
  const applications = [...byApplication.values()].filter((dates) => dates.length > 1)
    .map((dates) => dates.sort((a, b) => (a.attendanceDate < b.attendanceDate ? -1 : a.attendanceDate > b.attendanceDate ? 1 : a.id < b.id ? -1 : 1)));
  const grouped = new Set(applications.flat().map((row) => row.id));
  return { applications, others: rows.filter((row) => !grouped.has(row.id)) };
}

export async function OvertimeApplicationCard({ rows, dayTypes, decidable, own }: {
  rows: Correction[];
  dayTypes: ReadonlyMap<string, PlanOtDay>;
  /** Whether this reader decides this date now. */
  decidable: (row: Correction) => boolean;
  /** The reader filed it, or it is about them. */
  own: boolean;
}) {
  const [t, th, tDay, tDeduction, locale, today] = [await getTranslations('approvals'), await getTranslations('attendanceHistory'), await getTranslations('dayType'), await getTranslations('attendance.minuteDeduction'), await getLocale(), todayInKualaLumpur()];
  // 67038202: the column stands only where a date's Overtime Pattern takes the minutes of a break off. Its heading may run onto a
  // second line: Atelier keeps headings on one, and then the table would be wider than its box at 1280. In a narrower window the table
  // scrolls anyway, so there the rule has room for its sentence instead of one word a line.
  const deducts = rows.some((row) => row.minuteDeduction);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const first = rows[0], last = rows[rows.length - 1];
  const ids = rows.filter(decidable).map((row) => row.id);
  const total = rows.reduce((sum, row) => sum + (row.requestedOtMinutes ?? 0), 0);
  const reasons = [...new Set(rows.map((row) => row.reason).filter(Boolean))].join(' · ') || '—';
  // Dates of one application start on the same route and can part when some are decided first: one panel per different progress.
  const routes = new Map<string, Correction[]>();
  for (const row of rows) if (row.workflow) {
    const key = JSON.stringify([row.workflow.currentStage, row.workflow.currentParticipantSlot ?? null, row.workflow.stages, row.workflow.decisions.map((d) => [d.stageIndex, d.decision])]);
    routes.set(key, [...(routes.get(key) ?? []), row]);
  }
  const attachment = rows.find((row) => row.hasAttachment);
  const dayLabel = (row: Correction) => {
    const day = dayTypes.get(`${row.employmentId}|${row.attendanceDate}`), kind = day?.dayType;
    return kind === 'rest_day' ? t('otDayRestDay') : kind !== 'holiday' ? null : day?.dayUse ? dayUsedText(tDay, day.dayUse.used) : t('otDayHoliday');
  };
  const cell = 'px-3 py-2';
  return (
    <section className="border-b border-border p-4" aria-label={`${first.employee} · ${t('otApplicationDates', { count: rows.length })}`} data-overtime-application={rows.length}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
            <EmployeeCode code={first.employeeCode} />
            <span>{first.employee}</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{`${t('bulkBreakdownOvertime')} · ${t('otApplicationDates', { count: rows.length })}`}</span>
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="tabular-nums">{`${formatDmy(first.attendanceDate)} – ${formatDmy(last.attendanceDate)} · ${formatMinutesToHM(total)}`}</span>
            {` · ${reasons} · ${t('otApplicationSubmitted', { date: formatDmy(todayInKualaLumpur(first.createdAt)) })}`}
            {attachment && <span className="ml-2 inline-flex align-middle"><LeaveAttachmentCell href={`/attendance/requests/attachment/${attachment.id}?inline=1`} label={t('attachment')} /></span>}
          </p>
        </div>
        {own ? <span className="text-xs text-muted-foreground">{t('yourRequest')}</span> : <BulkGroupActions type="attendance" ids={ids} />}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">{t('otApplicationHelp')}</p>
      <div className="mt-2 overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className={`w-8 ${cell}`}><BulkGroupSelectAll type="attendance" ids={ids} label={t('otApplicationSelectAll')} /></th>
              <th className={`${cell} font-medium`}>{t('date')}</th>
              <th className={`${cell} font-medium`}>{t('otApplicationDay')}</th>
              <th className={`${cell} font-medium`}>{t('otApplicationPlanned')}</th>
              <th className={`${cell} font-medium`}>{t('otHoursLabel')}</th>
              <th className={`${cell} font-medium`}>{t('otApplicationActual')}</th>
              {deducts && <th className={`${cell} font-medium whitespace-normal!`}>{tDeduction('label')}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.id} id={approvalRowDomId(row.id)} tabIndex={-1} className="scroll-mt-24" data-application-date={row.attendanceDate}>
                <td className={cell}>{decidable(row) && <BulkRowCheckbox id={row.id} type="attendance" />}</td>
                <td className={`whitespace-nowrap ${cell} tabular-nums`}>{`${weekday.format(new Date(`${row.attendanceDate}T00:00:00Z`))}, ${formatDmy(row.attendanceDate)}`}</td>
                <td className={cell}>
                  {dayLabel(row) ? <span className="whitespace-nowrap rounded-full bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{dayLabel(row)}</span> : <span className="text-muted-foreground">—</span>}
                </td>
                <td className={`whitespace-nowrap ${cell} tabular-nums`}>
                  {row.plannedStartTime && row.plannedEndTime
                    ? `${row.plannedStartTime.slice(0, 5)} – ${row.plannedEndTime.slice(0, 5)}${row.plannedEndTime <= row.plannedStartTime ? ` (${th('nextDay')})` : ''}`
                    : '—'}
                </td>
                <td className={`whitespace-nowrap ${cell} tabular-nums`}>{row.requestedOtMinutes == null ? '—' : formatMinutesToHM(row.requestedOtMinutes)}</td>
                <td className={`whitespace-nowrap ${cell} tabular-nums text-muted-foreground`}>
                  {row.attendanceDate >= today && !row.systemOtMinutes ? t('otApplicationNotWorked') : row.systemOtMinutes == null ? '—' : formatMinutesToHM(row.systemOtMinutes)}
                  {!own && !decidable(row) && <span className="block text-[11px]">{th('pendingStage')}</span>}
                </td>
                {deducts && <td className={cell} data-application-deduction={row.minuteDeduction ? '' : undefined}>
                  {row.minuteDeduction ? <div className="min-w-24 max-xl:min-w-40">{overtimeDeductionRuleText(tDeduction, row.minuteDeduction)}<span className="block text-[11px] text-muted-foreground">{tDeduction('ruleAfterApproval')}</span></div> : <span className="text-muted-foreground">—</span>}
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {routes.size > 0 && (
        <details className="mt-2 text-xs">
          <summary className="min-h-11 cursor-pointer py-3 text-primary">{th('viewApprovalProgress')}</summary>
          {[...routes.values()].map((dates) => (
            <div key={dates[0].id} className="mb-3">
              {routes.size > 1 && <p className="font-medium tabular-nums">{dates.map((row) => formatDmy(row.attendanceDate)).join(', ')}</p>}
              <AttendanceWorkflowProgress workflow={dates[0].workflow} status={dates[0].status} />
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
