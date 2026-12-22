import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { AttendanceSettingsNavigation } from '@/components/attendance-settings-navigation';
import { BulkJobWatch } from '@/components/bulk-job-watch';
import { ErrorBanner, Field, PageHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { ActionButton } from '@/components/ui/action-button';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { DateField } from '@/components/ui/date-field';
import { SectionCard } from '@/components/ui/section-card';
import { shiftWindowRetirementView, type ShiftWindowReport, type ShiftWindowReportRow } from '@/core/shift-ot-window-retirement';
import { requireAdmin } from '@/lib/authz';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { SHIFT_WINDOW_MONTHS, type ShiftWindowDay } from '@/lib/shift-ot-window-retirement';
import { ShiftWindowsState, ShiftWindowsTable } from '../../shift-overtime-windows';
import { acceptShiftWindowDifferencesAction, endShiftWindowsAction, startShiftWindowCheckAction } from './actions';

/**
 * Board cd72cebb — "Overtime windows of a shift". The windows, the check of the last closed payroll months without them, the
 * differences HR accepts, and the date from which they stop applying (core/shift-ot-window-retirement.ts). Any administrator
 * reads the windows; only a group-wide HR administrator checks and ends them. Nothing on this page changes attendance or
 * pay. Route registered in lib/permissions.ts.
 */
export default async function ShiftOvertimeWindowsPage({ params, searchParams }: { params: Promise<{ shiftId: string }>; searchParams: Promise<{ error?: string }> }) {
  const s = await requireAdmin();
  const { shiftId } = await params, { error } = await searchParams;
  const view = await shiftWindowRetirementView(s, shiftId);
  if (!view) notFound();
  const t = await getTranslations('admin.shiftWindows');
  const { shift, windows, retiredFrom, check } = view, report = check?.report ?? null, job = check?.job ?? null;
  const ready = report !== null && report.current && report.open === 0 && !job?.active;
  const name = shift.code ? `${shift.name} (${shift.code})` : shift.name;
  return (
    <div className={pageWideCls}>
      <AttendanceSettingsNavigation />
      <PageHeader title={t('pageTitle', { shift: name })} description={t('pageDescription')} back={{ href: `/admin/attendance/${shift.id}#overtime-windows`, label: t('back') }} />
      <ErrorBanner message={error} />

      <SectionCard index={1} title={t('windowsTitle')} bodyClassName="space-y-4">
        <ShiftWindowsState retiredFrom={retiredFrom} />
        <ShiftWindowsTable windows={windows} />
        {!check && <p className="text-sm text-muted-foreground" data-shift-windows-read-only>{t('readOnly')}</p>}
      </SectionCard>

      {check && (
        <SectionCard index={2} title={t('checkTitle')} description={t('checkHint', { months: SHIFT_WINDOW_MONTHS })} bodyClassName="space-y-4">
          <BulkJobWatch running={!!job?.active} />
          {job && (
            <p role={job.active ? 'status' : 'alert'} data-shift-windows-job className={job.active ? 'text-sm' : 'text-sm text-destructive'}>
              {!job.active ? t('jobStopped', { reason: job.error ?? '—' }) : job.stepsTotal > 0 ? t('jobRunning', { done: job.stepsDone, total: job.stepsTotal }) : t('jobQueued')}
            </p>
          )}
          {retiredFrom === null && !job?.active && (
            <ActionNavigateForm action={startShiftWindowCheckAction}>
              <input type="hidden" name="shiftId" value={shift.id} />
              <ActionButton actionKind="processing" className={report ? btnGhost : btnPrimary}>{report ? t('runAgain') : t('run')}</ActionButton>
            </ActionNavigateForm>
          )}
          {report && <Report shiftId={shift.id} report={report} open={retiredFrom === null && !job?.active} />}
        </SectionCard>
      )}

      {check && retiredFrom === null && (
        <SectionCard index={3} title={t('endTitle')} description={t('endHint')} bodyClassName="space-y-4">
          {ready ? (
            <ActionNavigateForm action={endShiftWindowsAction} className="space-y-4">
              <input type="hidden" name="shiftId" value={shift.id} />
              <input type="hidden" name="comparisonId" value={report.id} />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('dateLabel')} required requiredAriaLabel={t('required')}>
                  <DateField name="retiredFrom" label={t('dateLabel')} required min={check.minimumDate} max={check.maximumDate} defaultValue={check.suggestedDate} className={inputCls} />
                </Field>
              </div>
              <ConfirmSubmit variant="default" confirmVariant="default" disableWhilePending title={t('confirmTitle')} description={t('confirmText')} confirmLabel={t('confirm')}>{t('end')}</ConfirmSubmit>
            </ActionNavigateForm>
          ) : (
            <p className="text-sm text-muted-foreground" data-shift-windows-blocked>
              {job?.active ? t('blockedRunning') : report === null ? t('blockedNoCheck') : !report.current ? t('blockedStale') : t('blockedDifferences', { count: report.open })}
            </p>
          )}
        </SectionCard>
      )}
    </div>
  );
}

/** What the last finished check found, and the form that accepts its differences. */
async function Report({ shiftId, report, open }: { shiftId: string; report: ShiftWindowReport; open: boolean }) {
  const t = await getTranslations('admin.shiftWindows');
  const waiting = report.rows.filter((row) => row.differs && row.accepted === null), mayAccept = open && report.current && waiting.length > 0;
  const signed = (minutes: number) => (minutes > 0 ? `+${minutes}` : String(minutes));
  const dayText = (day: ShiftWindowDay) => {
    const line = day.without === null ? t('dayUnknown', { date: formatDmy(day.date), recorded: day.recorded }) : t('dayLine', { date: formatDmy(day.date), recorded: day.recorded, without: day.without });
    return day.reason === 'dayChanged' ? `${line} ${t('reasonDayChanged')}` : day.reason === 'notRecalculated' ? `${line} ${t('reasonNotRecalculated')}` : day.reason === 'otherDay' ? `${line} ${t('reasonOtherDay')}` : line;
  };
  const who = (row: ShiftWindowReportRow) => [row.name, row.code ? `(${row.code})` : null].filter(Boolean).join(' ') || t('unnamed');
  const table = (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-shift-windows-report>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{t('employee')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{t('recorded')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{t('without')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{t('difference')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t('status')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {report.rows.map((row) => (
            <tr key={row.employmentId} data-differs={row.differs ? '' : undefined}>
              <td className="px-3 py-1.5 align-top">
                <label className="flex items-start gap-2">
                  {mayAccept && row.differs && row.accepted === null && (
                    <>
                      <input type="hidden" name="listedId" value={row.employmentId} />
                      <input type="checkbox" name="employmentId" value={row.employmentId} aria-label={t('choose', { name: who(row) })} className="mt-0.5 size-4 accent-primary" />
                    </>
                  )}
                  <span>{who(row)}</span>
                </label>
                {row.days.length > 0 && (
                  <details className="mt-1 text-xs text-muted-foreground">
                    <summary className="cursor-pointer">{t('daysTitle', { count: row.days.length })}</summary>
                    <ul className="mt-1 space-y-0.5">{row.days.map((day) => <li key={day.date}>{dayText(day)}</li>)}</ul>
                  </details>
                )}
              </td>
              <td className="px-3 py-1.5 text-right align-top tabular-nums">{row.recordedMinutes}</td>
              <td className="px-3 py-1.5 text-right align-top tabular-nums">{row.proposedMinutes}</td>
              <td className={`px-3 py-1.5 text-right align-top font-medium tabular-nums ${row.differs ? 'text-destructive' : ''}`}>{signed(row.proposedMinutes - row.recordedMinutes)}</td>
              <td className="px-3 py-1.5 align-top">{!row.differs ? t('same') : row.accepted === null ? t('reasonNeeded') : t('accepted', { reason: row.accepted })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="space-y-4 border-t border-border pt-4">
      <p className="text-sm" data-shift-windows-scope>
        {report.months.length === 0 ? t('noMonths', { date: formatDmyTime(report.createdAt) })
          : t('scope', { date: formatDmyTime(report.createdAt), months: report.months.map((month) => formatDmy(`${month}-01`).slice(3)).join(', '), employees: report.employees, days: report.days })}
      </p>
      {!report.current && open && <p role="note" className="text-sm text-amber-800 dark:text-amber-200" data-shift-windows-stale>{t('stale')}</p>}
      {report.months.length > 0 && report.differing === 0 && <p className="text-sm font-medium" data-shift-windows-same>{report.employees === 0 ? t('nobody') : t('allSame')}</p>}
      {report.rows.length < report.employees && <p className="text-xs text-muted-foreground">{t('listed', { shown: report.rows.length, total: report.employees })}</p>}
      {report.rows.length > 0 && (mayAccept ? (
        <ActionNavigateForm action={acceptShiftWindowDifferencesAction} className="space-y-4">
          <input type="hidden" name="shiftId" value={shiftId} />
          <input type="hidden" name="comparisonId" value={report.id} />
          {table}
          <div className="space-y-3 rounded-md border border-border p-3">
            <p className="text-sm">{t('acceptHint')}</p>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="allListed" value="1" className="mt-0.5 size-4 accent-primary" />
              {t('allListed', { count: waiting.length })}
            </label>
            <Field label={t('reasonLabel')} required requiredAriaLabel={t('required')}>
              <textarea name="reason" required rows={2} maxLength={500} className={inputCls} />
            </Field>
            <ActionButton actionKind="saving" className={btnGhost}>{t('accept')}</ActionButton>
          </div>
        </ActionNavigateForm>
      ) : table)}
    </div>
  );
}
