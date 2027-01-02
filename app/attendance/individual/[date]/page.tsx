import {AttendanceFormulaHistory} from '@/components/attendance-formula-pay-items';
import {listAttendanceFormulaResults} from '@/packs/attendance/service';
import {AttendanceUnclockedWork} from '@/components/attendance-unclocked-work';
import { parseAttendanceLevelProblemToken, attendanceLevelProblemMessageKey } from '@/lib/attendance-workflow-v3';
import {FormulaOvertimeDuration} from '@/components/formula-overtime-record';
import { classifyDay } from '@/packs/attendance/exceptions';
import { AttendanceDateSchedule, AttendanceDateOvertime } from '@/components/attendance-day-editor';
import { AttendanceDayApplications } from '@/components/attendance-day-applications';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { adminCompanyContextForPage, scopedSession } from '@/lib/scope';
import { AttendanceCloseDetailsButton } from '@/components/attendance-close-details';
import { AttendanceCloseStatus } from '@/components/attendance-close-status';
import { AttendancePayLines } from '@/components/attendance-pay-lines';
import { wasClosed } from '@/lib/attendance-close';
import { attendancePayDates } from '@/lib/attendance-pay-results';
import { formatDmy } from '@/lib/date-display';
import { isAdmin } from '@/lib/authz';
import { saveAttendanceClockDataAction } from './actions';
import { AttendanceClockData } from '@/components/attendance-clock-data';
import { attendanceForEmploymentRange, attendancePunchesForRange } from '@/core/attendance';
import { breakMinutesOf, otByRate, flagOf, statusOf, type AttendanceStatus, type AttendanceFlag } from '@/core/attendance-derive';
import { explainAttendanceDay } from '@/core/attendance-explain';
import { listEmployees } from '@/core/read';
import { employmentScheduleGroupName } from '@/core/roster';
import { canSubmitUnclockedAttendanceWork, attendanceClockData, clockCaptureEvidence, attendanceDayEditor, attendanceIrregularitiesForDate, attendancePayDay } from '@/packs/attendance/service';
import { Card, ErrorBanner, PageHeader, SectionHeader, Button, inputCls, pageWideCls } from '@/components/ui';
import { AttendanceDayTypeFields, DayField, DayFieldGrid, DayOvertimeRows } from '@/components/attendance-day-parts';
import { fmtMin, fmtDayDate, fmtCoord, osmPointHref } from '@/components/attendance-format';

/**
 * 570fd56e — ATTENDANCE › RECORDS › INDIVIDUAL ATTENDANCE › ONE DAY.
 *
 * The reporter's complaint was that the Individual Attendance list carried eighteen columns, six of them
 * holding an overtime figure that is 0.00 on an ordinary day. The eight calculation columns came off the
 * list; this is where they went. Nothing was deleted.
 *
 * ⚠️ NOT A SECOND SOURCE OF FIGURES. Every number here comes from the SAME range read the list performs
 * (`attendanceForEmploymentRange` for one date) and is rendered through the SAME `AttendanceFigureCells`
 * island with the SAME `explainAttendanceDay(calcTrace)` working. A day screen that derived or formatted a
 * figure of its own would eventually disagree with the list it was opened from, and with the OT report —
 * which is the failure this repo keeps re-learning (8ebf77ae). No read of its own, no arithmetic of its own.
 *
 * Date corrections and configured overtime rows use the attendance pack's dated correction owner.
 * Original application proposals remain intact; administrator amendments and decisions have their own trail.
 *
 * ALLOWANCE IS DELIBERATELY ABSENT. The reporter's list asks for one, but "allowance" is ambiguous in this
 * codebase between a BREAK allowance (`attendance_allowance_policy`, minutes an employee may be away) and a
 * pay allowance (a payroll component). Guessing would put a confident wrong section on a screen about
 * money-adjacent figures, so it is left out and the question is recorded for the reporter.
 */
/**
 * dae7a10f — the message keys the correction action may redirect with. An ALLOWLIST rather than
 * `t(sp.error)` on whatever arrives: `error` is an untrusted url value, and handing an arbitrary string
 * to the translator either prints the raw string back at the operator or throws MISSING_MESSAGE on a
 * screen that was otherwise fine.
 */
const CORRECTION_MESSAGES: readonly string[] = [
  'clockDataChanged',
  'clockDataPending',
  'clockDataPayrollClosed',
  'closedDate.hr',
  'correctionForbidden',
  'correctionBadDate',
  'correctionReasonRequired',
  'correctionNothingToChange',
  'correctionRejected',
  'correctionPendingAnotherApprover',
  'myDayWorkflowUnavailable',
];

export default async function IndividualAttendanceDayPage({
  params,
  searchParams,
}: {
  params: Promise<{ date: string }>;
  searchParams: Promise<{ emp?: string; from?: string; to?: string; error?: string; workflowProblem?: string; corrected?: string }>;
}) {
  const t = await getTranslations('attendance');
  const locale = await getLocale();
  const { s, scopeIds } = await scopedSession();
  const { date } = await params;
  const sp = await searchParams;
  const workflowProblem = parseAttendanceLevelProblemToken(sp.workflowProblem);
  const workflowText = await getTranslations('attendanceWorkflow');

  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRe.test(date)) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('dayTitle')} />
        <ErrorBanner message={t('dayNoRecord')} />
      </div>
    );
  }

  // The employee is resolved against the caller's own scope, exactly as the list does — the date in the
  // path is not an authorization boundary and must not become one.
  const employees = await listEmployees(s, scopeIds);
  const selected = employees.find((e) => e.employmentId === sp.emp) ?? null;

  if (!selected) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('dayTitle')} />
        <ErrorBanner message={t('dayNoRecord')} />
      </div>
    );
  }

  const [rows, punchesByAttendance, scheduleGroup] = await Promise.all([
    attendanceForEmploymentRange(s, selected.employmentId, date, date),
    attendancePunchesForRange(s, selected.employmentId, date, date),
    // r433 (faca1cfb round 1) — the Schedule Group is `employment.attendance_rule_id`, read for display only.
    employmentScheduleGroupName(s, selected.employmentId),
  ]);
  const row = rows[0] ?? null;
  /** dae7a10f — the one-action correction is an ADMIN affordance; everyone else keeps the link. */
  const admin = isAdmin(s);
  const [clockData,dayEditor,applications]=await Promise.all([admin?attendanceClockData(s,selected.employmentId,date):null,admin?attendanceDayEditor(s,selected.employmentId,date):null,attendanceIrregularitiesForDate(s,selected.employmentId,date)]);
  // 77cc26d7 — what this date gives to Payroll and whether HR has closed it, for administrators of the company that employed the person on it, and nobody else.
  const pay=admin?await attendancePayDay(s,{employmentId:selected.employmentId,companyIds:(await adminCompanyContextForPage(s)).scopeIds,date}):null;
  const paySection=pay?.results.length?<Card className="overflow-hidden" data-day-section="payroll-results"><SectionHeader title={t('payResults.dailyTitle')}/><div className="space-y-4 p-4">
    {pay.state&&<div className="flex flex-wrap items-start justify-between gap-3"><DayField label={t('closing.title')} value={<AttendanceCloseStatus state={pay.state}/>}/>
      {wasClosed(pay.state)&&<AttendanceCloseDetailsButton title={t('payResults.dateTitle',{name:selected.name,date:formatDmy(date)})} employmentId={selected.employmentId} name={selected.name} date={date} closed={pay.state.closed>0} mayUnlock={pay.mayUnlock}/>}</div>}
    <AttendancePayLines day={attendancePayDates(pay.results,{from:date,to:date})[0]??null} clock={row?{in:row.checkInAt?.slice(0,5)??null,out:row.checkOutAt?.slice(0,5)??null,start:row.shiftStart?.slice(0,5)??null,end:row.shiftEnd?.slice(0,5)??null}:null}/></div></Card>:null;
  const unclockedAvailable=admin?await canSubmitUnclockedAttendanceWork(s,selected.employmentId,date):false;
  const unclockedForm=unclockedAvailable?<AttendanceUnclockedWork employmentId={selected.employmentId} date={date}/>:null;
  const applicationsSection=await AttendanceDayApplications({data:dayEditor,applications,detected:row?classifyDay(row)?.section??null:null,employmentId:selected.employmentId,date});
  // Keyed by attendance id, exactly as the list reads it — no second shape for one fact.
  const punches = row?.attendanceId ? punchesByAttendance.get(row.attendanceId) ?? [] : [];
  // r423 (83c0d3c8, plan point 13) — WHERE each self-service clocking was made. Only punches backed by a
  // clock capture have evidence; manual, imported and legacy punches show nothing new. Read under the
  // caller's own session through the pack facade: the capture table's RLS (can_see_employment) is the same
  // visibility as the attendance rows on this page, so nobody sees more than they did.
  const evidence = await clockCaptureEvidence(
    s,
    punches.map((p) => p.clockCaptureId).filter((id): id is string => id != null),
  );

  const backHref = `/attendance/individual?emp=${encodeURIComponent(selected.employmentId)}${
    sp.from ? `&from=${encodeURIComponent(sp.from)}` : ''
  }${sp.to ? `&to=${encodeURIComponent(sp.to)}` : ''}`;

  if (!row) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('dayTitle')} description={`${selected.name} · ${fmtDayDate(date, locale)}`} />
        <Link href={backHref} className="text-sm font-medium text-primary hover:underline">
          ← {t('dayBackToList')}
        </Link>
        <Card className="p-6 text-sm text-muted-foreground">{t('dayNoRecord')}</Card>
        {paySection}
        {applicationsSection}
        {unclockedForm}
        {clockData && <AttendanceClockData key={selected.employmentId + date + clockData.baseline + (sp.error === 'clockDataPending' ? 'pending' : '')} data={clockData} employmentId={selected.employmentId} date={date} action={saveAttendanceClockDataAction} />}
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
    under: t('flagUnder'),
    odd: t('flagOdd'),
  };

  const ot = otByRate(row);
  const status = statusOf(row);
  const flag = flagOf(row);

  // The shift's SPAN less its NET scheduled minutes is the unpaid break — the engine's own arithmetic, not
  // a second definition. Null whenever either half is missing (a policy day or a rest day has no shift).
  const breakMinutes = breakMinutesOf(row);

  // r433 — ONLY THE ITEMS THAT APPLY. The eight fixed columns are gone; each row is built from the day's
  // STORED results (lateness, early out, the flat bucket and the five rate buckets), the SAME numbers
  // `otByRate` and the row already carried, and a zero is simply not listed. Labels are the existing
  // column-heading keys, written as literals so the key-usage guards still see them.
  const explanation = explainAttendanceDay(row.calcTrace);
  const otCandidates: { only: 'lateness' | 'earlyOut' | 'flat' | 'ot00' | 'ot10' | 'ot15' | 'ot20' | 'ot30'; label: string; minutes: number|null }[] = [
    { only: 'lateness', label: t('colLateness'), minutes: row.lateMinutes ?? 0 },
    { only: 'earlyOut', label: t('colEarlyOut'), minutes: row.earlyOutMinutes ?? 0 },
    { only: 'flat', label: t('colOtFlat'), minutes: ot.flat },
    { only: 'ot00', label: t('colOt00'), minutes: ot.ot00 },
    { only: 'ot10', label: t('colOt10'), minutes: ot.ot10 },
    { only: 'ot15', label: t('colOt15'), minutes: ot.ot15 },
    { only: 'ot20', label: t('colOt20'), minutes: ot.ot20 },
    { only: 'ot30', label: t('colOt30'), minutes: ot.ot30 },
  ];
  const otItems = otCandidates.filter((c) => (c.minutes??0) > 0);

  const Field = DayField;
  const DASH = '—';

  const formulaPayItems=admin?await listAttendanceFormulaResults(s,{employmentId:selected.employmentId,date}):[];

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('dayTitle')} description={`${selected.name} · ${fmtDayDate(date, locale)}`} />

      <Link href={backHref} className="inline-block text-sm font-medium text-primary hover:underline">
        ← {t('dayBackToList')}
      </Link>

      {!admin&&<Link href="/attendance/requests" className="inline-block text-sm font-medium text-primary hover:underline">{t('dayEditCorrection')}</Link>}

      {/* dae7a10f — the correction's outcome. The action redirects with a message KEY, never a sentence,
          so the six locales stay the one place wording lives. An unknown key renders nothing rather than
          printing itself at the operator. */}
      {sp.error && CORRECTION_MESSAGES.includes(sp.error) && <ErrorBanner message={t(sp.error)} />}
      {workflowProblem && <ErrorBanner message={`${workflowProblem.levelIndex == null ? '' : `${workflowText('stageNumber', { number: workflowProblem.levelIndex + 1 })}: `}${workflowText(`v3.${attendanceLevelProblemMessageKey(workflowProblem)}`)}`}/>}
      {sp.corrected === '1' && !sp.error && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300">
          {t('correctionSaved')}
        </div>
      )}

      {/* r433 (faca1cfb round 1) — 0 · EMPLOYEE INFORMATION. Whose day this is. Every value is a column the
          scoped employee read already returns, plus the Schedule Group name; nothing is derived here. */}
      <Card className="overflow-hidden" data-day-section="employee">
        <SectionHeader title={t('daySecEmployee')} />
        <DayFieldGrid>
          <Field label={t('dayInfoName')} value={selected.name} />
          <Field label={t('colEmployeeId')} value={selected.employeeCode ?? DASH} />
          <Field label={t('dayInfoCompany')} value={selected.company ?? DASH} />
          <Field label={t('dayInfoDepartment')} value={selected.department ?? DASH} />
          <Field label={t('dayInfoPosition')} value={selected.position ?? DASH} />
          <Field label={t('dayInfoDate')} value={fmtDayDate(date, locale)} />
          <Field label={t('dayInfoScheduleGroup')} value={scheduleGroup ?? t('dayInfoScheduleGroupNone')} />
        </DayFieldGrid>
      </Card>

      {formulaPayItems.length > 0 && <AttendanceFormulaHistory rows={formulaPayItems} />}

      {/* r433 — 1 · CLOCK DATE AND BREAK TIME. The old Shift details and Break time cards, one section: the
          date, the shift period and the break together. The break is DERIVED (shift span less net
          scheduled minutes), never stored, and the caption says so. */}
      <Card className="overflow-hidden" data-day-section="clock-break">
        <div className="flex items-center justify-between gap-3 border-b border-border pr-4"><SectionHeader className="border-b-0" title={t('daySecClockBreak')} />{dayEditor&&<AttendanceDateSchedule key={dayEditor.baseline} data={dayEditor} employmentId={selected.employmentId} date={date}/>}</div>
        <DayFieldGrid cols={3}>
          <Field label={t('dayInfoDate')} value={fmtDayDate(date, locale)} />
          <Field
            label={t('dayShiftLabel')}
            value={
              row.shiftCode && row.shiftStart && row.shiftEnd
                ? t('dayShiftPeriod', {
                    shift: row.shiftCode,
                    start: row.shiftStart,
                    end: row.shiftEnd,
                    hours: fmtMin(row.scheduledMinutes),
                  })
                : (row.shiftCode ?? DASH)
            }
          />
          <AttendanceDayTypeFields texts={await getTranslations('dayType')} day={row} scheduled={dayEditor?.schedule.dayKind} format={kind=>t(`dayEdit.kind.${kind}`)} override={dayEditor?.leave.length?`${t('dayEdit.onLeave')} · ${dayEditor.leave.map(l=>l.name).join(', ')}`:undefined} />
          <Field label={t('daySecBreak')} value={fmtMin(breakMinutes)} />
        </DayFieldGrid>
        {!row.shiftCode && <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('dayNoShift')}</div>}
        <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t('dayBreakDerived')}</div>
      </Card>

      {/* 3 · CLOCK DATA — the pair, plus every punch when the day carries more than two. */}
      <Card className="overflow-hidden">
        <SectionHeader title={clockData ? t('clockData.summary') : t('daySecClock')} />
        <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
          <Field label={t('colCheckIn')} value={row.checkInAt?.slice(0, 5) ?? DASH} />
          <Field label={t('colCheckOut')} value={row.checkOutAt?.slice(0, 5) ?? DASH} />
          <Field label={t('colActualHours')} value={fmtMin(row.workedMinutes)} />
          <Field label={t('colStatus')} value={statusText[status]} />
          <Field label={t('colFlag')} value={flag?flagText[flag]:DASH} />
          <Field label={t('colLateness')} value={fmtMin(row.lateMinutes)} />
          <Field label={t('colEarlyOut')} value={fmtMin(row.earlyOutMinutes)} />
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
                  className="inline-flex flex-col rounded-md border border-border bg-background px-2 py-0.5 tabular-nums"
                >
                  <span className="inline-flex items-center gap-1">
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
                  {(() => {
                    const ev = p.clockCaptureId ? evidence.get(p.clockCaptureId) : undefined;
                    if (!ev) return null;
                    if (ev.geofenced) {
                      return (
                        <span data-clock-evidence="geofenced" className="text-[11px] text-muted-foreground">
                          {t('clockEvidenceGeofenced', {
                            site: ev.locationName ?? DASH,
                            distance: ev.distanceM ?? 0,
                            radius: ev.radiusM ?? 0,
                          })}
                        </span>
                      );
                    }
                    return (
                      <span data-clock-evidence="not-enforced" className="text-[11px] text-muted-foreground">
                        {t('clockEvidenceNotRequired')} ·{' '}
                        {ev.lat != null && ev.lng != null && ev.accuracyM != null ? (
                          <a
                            href={osmPointHref(ev.lat, ev.lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2 hover:text-foreground"
                          >
                            {t('clockEvidenceCoordinates', { lat: fmtCoord(ev.lat), lng: fmtCoord(ev.lng), accuracy: Math.round(ev.accuracyM) })}
                          </a>
                        ) : t(`clock.captureLocation.${ev.locationStatus&&ev.locationStatus!=='recorded'?ev.locationStatus:'unknown'}`)}
                      </span>
                    );
                  })()}
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      {clockData && <AttendanceClockData key={selected.employmentId + date + clockData.baseline + (sp.error === 'clockDataPending' ? 'pending' : '')} data={clockData} employmentId={selected.employmentId} date={date} action={saveAttendanceClockDataAction} />}

      {/* 4 · OVERTIME + 5 · IRREGULARITY — the eight cells that came off the list, in the SAME island with
          the SAME working, so this screen and the list can never explain one day two ways. */}
      <Card className="overflow-hidden" data-day-section="overtime">
        <SectionHeader title={t('daySecOt')} />
        {row.formulaOvertime&&<div className="p-4 text-sm"><FormulaOvertimeDuration record={row.formulaOvertime}/></div>}
        {!row.formulaOvertime&&dayEditor?<AttendanceDateOvertime key={dayEditor.baseline} data={dayEditor} employmentId={selected.employmentId} date={date}/>:otItems.length === 0 ? (
          <p hidden={!!row.formulaOvertime} data-day-ot-none className="px-4 py-3 text-sm text-muted-foreground">{t('dayOtNone')}</p>
        ) : (
          <>
            <DayOvertimeRows
              items={otItems.map(({ only, label }) => ({ only, label }))}
              figures={{
                lateMinutes: row.lateMinutes,
                earlyOutMinutes: row.earlyOutMinutes,
                ot,
                hasRow: row.attendanceId != null,
                explanation,
              }}
              itemHeading={t('dayOtColItem')}
              amountHeading={t('dayOtColAmount')}
              footnote={t('dayOtOnlyApplicable')}
            />
          </>
        )}
      </Card>

      {paySection}
      {applicationsSection}
      {unclockedForm}

    </div>
  );
}
