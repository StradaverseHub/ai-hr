import { AttendanceSubmissionRouteProgress } from '@/components/attendance-route-progress';
import { parseAttendanceLevelProblemToken, attendanceLevelProblemMessageKey } from '@/lib/attendance-workflow-v3';
import { ATTENDANCE_SUBMISSION_REASONS } from '@/lib/attendance-workflow-submission';
import {FormulaOvertimeDuration} from '@/components/formula-overtime-record';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { requestOwnAttendanceDayAction } from './actions';
import { readAttendanceRecordDay, ownAttendanceSubmissionRoute, breakMinutesOf, otByRate, flagOf, personalAttendanceStatus, explainAttendanceDay, type AttendanceStatus, type AttendanceFlag } from '@/packs/attendance/service';
import {ownAttendanceRecordSubject} from '../subject';
import { Card, ErrorBanner, PageHeader, SectionHeader, Button, inputCls, pageWideCls } from '@/components/ui';
import { AttendanceDayTypeFields } from '@/components/attendance-day-parts';
import { AttendanceFigureCells } from '@/components/attendance-figure-cells';
import { fmtMin, fmtDayDate } from '@/components/attendance-format';
import { attendanceCalendarBackHref, calendarReturnParams, type AttendanceCalendarReturn } from '../../my-roster/attendance-links';

/** Employee day view: every subject read resolves from the authenticated person's own employment. */
const CORRECTION_MESSAGES: readonly string[] = [
  'correctionForbidden',
  'correctionBadDate',
  'correctionReasonRequired',
  'correctionNothingToChange',
  'correctionRejected',
  'clockDataPayrollClosed',
  'closedDate.own',
  'myDayWorkflowUnavailable',
  'myDayPending',
  'myDayFuture',
  'myDayBadTimes',
];

export default async function MyAttendanceDayPage({
  params,
  searchParams,
}: {
  params: Promise<{ date: string }>;
  searchParams: Promise<{ from?: string; to?: string; error?: string; correctionError?: string; workflowProblem?: string; workflowRefusal?: string; corrected?: string; employmentId?:string|string[]; home?:string;
    /** AI v2 W2: the clock times a chat card asked for (HH:MM), opened by its Edit button. They only seed the boxes. */
    checkIn?: string|string[]; checkOut?: string|string[] } & AttendanceCalendarReturn>;
}) {
  const t = await getTranslations('attendance');
  const locale = await getLocale();
  await requireModule('attendance');
  const { s } = await scopedSession();
  const { date } = await params;
  const sp = await searchParams;
  const correctionError = sp.correctionError ?? sp.error;
  const askedTime = (value: string | string[] | undefined) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
  const askedIn = askedTime(sp.checkIn), askedOut = askedTime(sp.checkOut);
  const workflowProblem = parseAttendanceLevelProblemToken(sp.workflowProblem);
  const workflowRefusal = ATTENDANCE_SUBMISSION_REASONS.find(reason=>reason===sp.workflowRefusal);
  const workflowText = await getTranslations('attendanceWorkflow');
  // The "Goes to" label is the shared request-form key, which lives in `me` (not `attendance`).
  const meText = await getTranslations('me');

  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRe.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('dayTitle')} />
        <ErrorBanner message={t('dayNoRecord')} />
      </div>
    );
  }

  const selected = await ownAttendanceRecordSubject(s,sp.employmentId);
  if(sp.employmentId!==undefined&&!selected)notFound();

  if (!selected) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('dayTitle')} />
        <ErrorBanner message={t('dayNoRecord')} />
      </div>
    );
  }

  const subjectDescription=[selected.name,...(typeof sp.employmentId==='string'?[selected.company,selected.employeeCode]:[]),fmtDayDate(date,locale)].filter(Boolean).join(' · ');
  const { row, punches, pending } = await readAttendanceRecordDay(s, selected.employmentId, date);
  const future = date > todayInKualaLumpur();
  const route = row && !pending && !future ? await ownAttendanceSubmissionRoute(s, selected.employmentId, 'irregularity') : null;
  // 237c31e6 — the approval progress panel (every level, approver name · Employee ID) or the native submission refusal
  // with the unresolved level's warning; resolved once, read-free, so the page renders the same in static markup.
  const approver = route ? await AttendanceSubmissionRouteProgress({ route }) : null;

  const backHref = sp.home==='1'&&typeof sp.employmentId==='string'
    ?'/?'+new URLSearchParams({employmentId:sp.employmentId})
    :sp.calendar==='1'?attendanceCalendarBackHref(sp,date)
    :typeof sp.employmentId==='string'?'/attendance/my-records?'+new URLSearchParams({employmentId:sp.employmentId,...(sp.from?{from:sp.from}:{}),...(sp.to?{to:sp.to}:{})})
    :attendanceCalendarBackHref(sp, date);
  const returnParams = calendarReturnParams(sp);

  if (!row) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('dayTitle')} description={subjectDescription} />
        <Link href={backHref} className="text-sm font-medium text-primary hover:underline">
          ← {t(sp.home==='1'&&typeof sp.employmentId==='string'?'myDayHomeBack':'myDayBack')}
        </Link>
        <Card className="p-6 text-sm text-muted-foreground">{t('dayNoRecord')}</Card>
      </div>
    );
  }

  const statusText: Record<AttendanceStatus, string> = {
    present: t('statusPresent'),
    absent: t('statusAbsent'),
    exempt: t('statusExempt'),
    rest: t('statusRest'),
    off: t('statusOff'),
    ph: t('statusPh'),
    on_leave: t('statusOnLeave'),
  };
  const flagText: Record<Exclude<AttendanceFlag, null>, string> = {
    late: t('flagLate'),
    under: t('myCalendar.shortHours'),
    odd: t('myCalendar.incompleteEntry'),
  };

  const ot = otByRate(row);
  const status = personalAttendanceStatus(row, todayInKualaLumpur());
  const flag = flagOf(row);

  // The shift's SPAN less its NET scheduled minutes is the unpaid break — the engine's own arithmetic, not
  // a second definition. Null whenever either half is missing (a policy day or a rest day has no shift).
  const breakMinutes = breakMinutesOf(row);

  const Field = ({ label, value }: { label: string; value: string }) => (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm tabular-nums">{value}</div>
    </div>
  );
  const DASH = '—';

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('dayTitle')} description={subjectDescription} />

      <Link href={backHref} className="inline-block text-sm font-medium text-primary hover:underline">
        ← {t(sp.home==='1'&&typeof sp.employmentId==='string'?'myDayHomeBack':'myDayBack')}
      </Link>

      {correctionError && CORRECTION_MESSAGES.includes(correctionError) && <ErrorBanner message={t(correctionError)} />}
      {workflowProblem && <ErrorBanner message={`${workflowProblem.levelIndex == null ? '' : `${workflowText('stageNumber', { number: workflowProblem.levelIndex + 1 })}: `}${workflowText(`v3.${attendanceLevelProblemMessageKey(workflowProblem)}`)}`}/>}
      {workflowRefusal&&<ErrorBanner message={workflowText(`submissionRefusals.${workflowRefusal}`)} />}
      {sp.corrected === '1' && !correctionError && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300">
          {t('myDaySubmitted')}
        </div>
      )}

      {/* 1 · SHIFT DETAILS */}
      <Card className="overflow-hidden">
        <SectionHeader title={t('daySecShift')} />
        <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
          <Field label={t('colShiftCode')} value={row.shiftCode ?? DASH} />
          <Field label={t('colCheckIn')} value={row.shiftStart ?? DASH} />
          <Field label={t('colCheckOut')} value={row.shiftEnd ?? DASH} />
          <Field label={t('colShiftHours')} value={fmtMin(row.scheduledMinutes)} />
          {(row.dayUse||row.dayType)&&<AttendanceDayTypeFields texts={await getTranslations('dayType')} day={row} format={kind=>t(`dayEdit.kind.${kind}`)} />}
        </div>
        {!row.shiftCode && <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('dayNoShift')}</div>}
      </Card>

      {/* 2 · BREAK TIME — derived, and captioned as derived. */}
      <Card className="overflow-hidden">
        <SectionHeader title={t('daySecBreak')} />
        <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
          <Field label={t('daySecBreak')} value={fmtMin(breakMinutes)} />
        </div>
        <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('dayBreakDerived')}</div>
      </Card>

      {/* 3 · CLOCK DATA — the pair, plus every punch when the day carries more than two. */}
      <Card className="overflow-hidden">
        <SectionHeader title={t('daySecClock')} />
        <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
          <Field label={t('colCheckIn')} value={row.checkInAt?.slice(0, 5) ?? DASH} />
          <Field label={t('colCheckOut')} value={row.checkOutAt?.slice(0, 5) ?? DASH} />
          <Field label={t('colActualHours')} value={fmtMin(row.workedMinutes)} />
          <Field label={t('colStatus')} value={status ? statusText[status] : DASH} />
        </div>
        {punches.length > 0 && (
          <div className="border-t border-border px-4 py-3">
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t('punchTrail')}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {punches.map((p, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 tabular-nums"
                >
                  <span className="font-medium text-foreground">{p.punchAt.slice(0, 5)}</span>
                  <span
                    className={
                      p.direction === 'in'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-indigo-600 dark:text-indigo-400'
                    }
                  >
                    {p.direction === 'in' ? t('punchIn') : t('punchOut')}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* 4 · OVERTIME + 5 · IRREGULARITY — the eight cells that came off the list, in the SAME island with
          the SAME working, so this screen and the list can never explain one day two ways. */}
      <Card className="overflow-hidden">
        <SectionHeader title={t('daySecOt')} />
        {row.formulaOvertime&&<div className="p-4 text-sm"><FormulaOvertimeDuration record={row.formulaOvertime}/></div>}
        <p className="px-4 text-xs text-muted-foreground sm:hidden">{t('otScrollHint')}</p><div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-right font-medium">{t('colLateness')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colEarlyOut')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colOtFlat')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colOt00')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colOt10')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colOt15')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colOt20')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colOt30')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              <tr>
                <AttendanceFigureCells
                  lateMinutes={row.lateMinutes}
                  earlyOutMinutes={row.earlyOutMinutes}
                  ot={ot}
                  hasRow={row.attendanceId != null}
                  explanation={explainAttendanceDay(row.calcTrace)}
                />
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <SectionHeader title={t('daySecIrregular')} />
        <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
          <Field label={t('colStatus')} value={status ? statusText[status] : DASH} />
          <Field label={t('colFlag')} value={flag ? flagText[flag] : DASH} />
          <Field label={t('colLateness')} value={fmtMin(row.lateMinutes)} />
          <Field label={t('colEarlyOut')} value={fmtMin(row.earlyOutMinutes)} />
        </div>
        {pending && <p className="border-t border-border px-4 py-3 text-sm font-medium text-amber-700 dark:text-amber-400">{t('myDayPending')}</p>}
        {future && <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">{t('myDayFuture')}</p>}
        <form action={requestOwnAttendanceDayAction} className="border-t border-border px-4 py-3">
          {route?.available&&<input type="hidden" name="workflowFingerprint" value={route.fingerprint} />}
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="from" value={sp.from ?? ''} />
          <input type="hidden" name="to" value={sp.to ?? ''} />
          {typeof sp.employmentId==='string'&&<input type="hidden" name="employmentId" value={sp.employmentId}/>}
          {sp.home==='1'&&<input type="hidden" name="home" value="1"/>}
          {Object.entries(returnParams).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          <fieldset disabled={pending || future} className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:items-end disabled:opacity-60">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t('colCheckIn')}
              <input type="time" name="checkIn" defaultValue={askedIn ?? row.checkInAt?.slice(0, 5) ?? ''} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t('colCheckOut')}
              <input type="time" name="checkOut" defaultValue={askedOut ?? row.checkOutAt?.slice(0, 5) ?? ''} className={inputCls} />
            </label>
            <label className="flex min-w-0 sm:min-w-[14rem] flex-1 flex-col gap-1 text-xs text-muted-foreground">
              {t('dayCorrectReason')}
              <input name="reason" required maxLength={500} className={inputCls} />
            </label>
            <Button type="submit" variant="outline" size="sm" disabled={route?.available===false}>{t('myDaySubmit')}</Button>
          </fieldset>
          {approver&&<div className="mt-3" data-approval-progress><div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{meText('otGoesToLabel')}</div><div className="mt-1">{approver}</div></div>}
          <p className="mt-3 text-[11px] text-muted-foreground">{t('myDayApprovalNote')}</p>
        </form>
      </Card>
    </div>
  );
}
