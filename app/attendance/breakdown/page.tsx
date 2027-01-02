import {FormulaOvertimeDuration} from '@/components/formula-overtime-record';
import {overtimeDeductionText} from '@/components/overtime-deduction-text';
import { getLocale, getTranslations } from 'next-intl/server';
import { placeStickyColumns } from '@/lib/sticky-columns';
import { cookies } from 'next/headers';
import { scopedAdmin } from '@/lib/scope';
import { ATTENDANCE_RANGE_MAX_DAYS, attendancePayForDates } from '@/packs/attendance/service';
import { AttendancePayLines } from '@/components/attendance-pay-lines';
import { attendancePayDates } from '@/lib/attendance-pay-results';
import {readIndividualAttendance} from '../individual/read';
import {resolveMyAttendanceRange} from '../my-records/range';
import { type AttendanceStatus } from '@/core/attendance-derive';
import { formatOtRate } from '@/lib/ot-rate';
import { explainAttendanceDay } from '@/core/attendance-explain';
import {readEmployeeChoices} from '@/core/employee-choice';
import { readAttendanceBreakdown, type BreakdownDay, type BreakdownMinutes, type BreakdownPeriod } from '@/core/attendance-breakdown-read';
import { listAttendanceBreakdownExports } from '@/core/attendance-breakdown-export';
import { dayAlsoText, moneyText, postingText } from '@/core/attendance-breakdown-sheet';
import { Button, Card, EmployeeName, PageHeader, inputCls } from '@/components/ui';
import {
  CollapsibleEmployeePanel,
  EmployeeScopePanel,
} from '@/components/collapsible-employee-panel';
import { fmtMin, fmtDayDate, fmtDayName } from '@/components/attendance-format';
import { Pager } from '@/components/pager';
import { parsePageQuery } from '@/lib/pagination';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { startAttendanceBreakdownExportAction } from './export-actions';
import { AttendanceBreakdownExportMenu } from './export-menu';
import { AttendanceBreakdownPeriodSummary } from './period-summary';

/**
 * 22d67223 — ATTENDANCE › ATTENDANCE BREAKDOWN DETAIL; 383bf151 — the daily review of how attendance turns into payroll.
 *
 * The reporter's words (22d67223): "primarily intended for viewing, verification, troubleshooting, and
 * payroll/attendance calculation checking". So this is the AUDIT surface, and it is the deliberate opposite
 * of 570fd56e — which took eight calculation columns OFF Individual Attendance because eighteen columns
 * could not be scanned. One screen to review a month, one to interrogate it.
 *
 * 383bf151 took the eight overtime-rate and Flag columns OFF this table too, and put the working behind a per-day
 * "Details" disclosure in sections A–E (daily attendance, overtime, attendance allowance, absence deduction, other
 * attendance deductions) plus a period summary of the results Payroll works out once per period. The minutes by rate
 * are not lost: they are in each day's Details, on the day page and in the export.
 *
 * ⚠️ NOT A SECOND SOURCE OF FIGURES ("shall use the existing attendance calculation data… shall not create a separate
 * calculation"). The day rows come from `attendanceForEmploymentRange`'s page reader — the SAME read Individual
 * Attendance and its day screen use; every payroll-facing figure comes from core/attendance-breakdown-read.ts, which
 * reads the stored overtime, allowance, formula and payslip records and never recomputes; every duration is formatted
 * by the SAME `fmtMin` the other tables use. Nothing is stored. Ringgit amounts are shown only where the caller holds
 * payroll rights for the employee's company; everyone else reads "Amount hidden".
 *
 * THE TRACE IS READ THROUGH `explainAttendanceDay`, NEVER OFF `calcTrace` DIRECTLY. That field is typed
 * `unknown` on purpose (core/attendance.ts ~:2314) so only the module that validates its version may read
 * it. A day whose trace is missing or from an unknown version prints "not recorded" rather than a confident blank.
 * Q3 (383bf151): the grace period shown is the setting the day's trace recorded, not a figure of forgiven minutes.
 *
 * ── COLUMNS THE REPORTER ASKED FOR (22d67223) THAT ARE NOT HERE, AND WHY ──────────────────────────────
 * About a third of the ~35 requested fields have no source in this system, and on a screen whose entire
 * purpose is checking figures a plausible-but-wrong column is worse than an absent one:
 *   · Shift First/Second Half Working Mins, Leave Code 1st/2nd Half — no half-day split is stored.
 *   · Late on Shift Break / Early Out on Shift Break / Flexi Break — the trace holds `breakMinutes` and
 *     `breakSpanned` only; there are no punches WITHIN a break.
 *   · Early In / Early In Shift / Late In Shift / Late Out / Early Out in Shift — UNKNOWN which figures are meant.
 *   · Shift Group ID, Day Type Today, Day Code — UNKNOWN.
 *   · Schedule Overtime — planned OT is its own function. (Approved overtime is now shown in Details, read from the
 *     stored overtime duration evidence for pattern days; it is not a column.)
 */
/** Its own cookie, so collapsing this panel says nothing about any other screen's. */
const PANEL_COOKIE = 'attendance-breakdown-panel';

export default async function AttendanceBreakdownPage({
  searchParams,
}: {
  searchParams: Promise<{ emp?: string; from?: string; to?: string; page?: string; size?: string; export?: string }>;
}) {
  const t = await getTranslations('attendance');
  const tDeduction = await getTranslations('attendance.minuteDeduction');
  const locale = await getLocale();
  // ⚠️ scopedAdmin, NOT scopedSession, and the difference is a leak rather than a preference.
  // `scopedSession` resolves a COMPANY scope; the employee-choice population is tenant-scoped and filtered only by
  // those company ids, with no narrowing by role. Under scopedSession a plain employee deep-linking this
  // URL would get a picker naming every colleague in their company and could read any one of their full
  // calculation audits. The adminOnly flag on the nav row hides the link and protects nothing — which is
  // the exact failure test/attendance-menu-relocation.test.ts exists to catch. The export route and the export
  // action open the same door (scopedAdmin) and authorize the employee through the same choice read.
  const { s, scopeIds } = await scopedAdmin();
  const sp = await searchParams;

  const todayIso = todayInKualaLumpur();
  const range=resolveMyAttendanceRange(sp,todayIso,ATTENDANCE_RANGE_MAX_DAYS);
  const {from,to}=range;
  const rangeError=range.refusal==='invalid'?t('myCalendar.invalidRange'):
    range.refusal==='inverted'?t('myRecords.rangeInverted'):
    range.refusal==='too_long'?t('myRecords.rangeTooLong',{days:range.days,max:ATTENDANCE_RANGE_MAX_DAYS}):undefined;

  const choices=await readEmployeeChoices(s,{companyIds:scopeIds,labelMode:'names',selectedId:sp.emp});
  const selected=choices.selected;
  const selectedEmp=selected?.employmentId;

  // Selection is independently authorized outside the current picker page/search.
  // The rail shares the old native population and never grants detail access.
  // Read on the SERVER so the first paint is already collapsed or open — the component's own note on why
  // this is not client state: otherwise the panel flashes open and then folds.
  const panelDefaultOpen = (await cookies()).get(PANEL_COOKIE)?.value !== '0';

  const {dayPage,pgState,punchesByAttendance}=await readIndividualAttendance(s,selectedEmp,range,parsePageQuery(sp));
  // 383bf151 — the stored payroll-facing results for the same page of days: a fixed number of set-based reads.
  const review = selectedEmp && !range.refusal && dayPage.length
    ? await readAttendanceBreakdown(s, selectedEmp, dayPage, from, to)
    : { days: [] as BreakdownDay[], periods: [] as BreakdownPeriod[], amountVisible: new Map<string, boolean>() };
  const reviewByDate = new Map(review.days.map((d) => [d.date, d]));
  // 77cc26d7 — what each of these days gives to Payroll, from the one reader Attendance Payroll Results shows. Only for companies where the
  // reader is an HR administrator: somebody who only manages the employee, and is HR elsewhere, has no such section, as on the day's screen.
  const payDates = review.days.map((d) => d.date).sort();
  const payResults = selectedEmp && payDates.length
    ? await attendancePayForDates(s, { employmentId: selectedEmp, companyIds: scopeIds, from: payDates[0], to: payDates[payDates.length - 1] }) : [];
  const payByDate = new Map(attendancePayDates(payResults).map((d) => [d.date, d]));
  const amountsHidden = [...review.amountVisible.values()].some((v) => !v);
  const files = await listAttendanceBreakdownExports(s, scopeIds);

  const statusText: Record<AttendanceStatus, string> = {
    present: t('statusPresent'),
    absent: t('statusAbsent'),
    exempt: t('statusExempt'),
    rest: t('statusRest'),
    off: t('statusOff'),
    ph: t('statusPh'),
    on_leave: t('statusOnLeave'),
  };
  const dayTypeText = {
    normal: t('breakdownReview.dayType.normal'),
    off: t('breakdownReview.dayType.off'),
    rest: t('breakdownReview.dayType.rest'),
    holiday: t('breakdownReview.dayType.holiday'),
    replacement: t('breakdownReview.dayType.replacement'),
  };
  const outcomeText = {
    ready: t('breakdownReview.outcome.ready'),
    ineligible: t('breakdownReview.outcome.ineligible'),
    refused: t('breakdownReview.outcome.refused'),
  };
  const approvalText: Record<string, string> = {
    approved: t('breakdownReview.approval.approved'),
    pending: t('breakdownReview.approval.pending'),
    rejected: t('breakdownReview.approval.rejected'),
    notRequired: t('breakdownReview.approval.notRequired'),
    unknown: t('breakdownReview.approval.unknown'),
  };
  const unitText = {
    minutes: t('breakdownReview.unit.minutes'),
    hours: t('breakdownReview.unit.hours'),
    days: t('breakdownReview.unit.days'),
    amount: t('breakdownReview.unit.amount'),
  };
  // The sheet helpers take a key-relative translator; every key they read is pinned in all six locales by
  // test/383bf151-attendance-breakdown-review.test.ts (BREAKDOWN_TEXT_KEYS).
  const rt = (key: string, values?: Record<string, string | number>) => t(`breakdownReview.${key}` as never, values as never);
  const notRecordedText = t('breakdownReview.notRecorded');
  const hiddenText = t('breakdownReview.amountHidden');
  const minutesText = (m: BreakdownMinutes) => m.state === 'known' ? m.text : m.state === 'hidden' ? hiddenText : notRecordedText;
  const noticeKey = sp.export === 'queued' ? t('breakdownReview.notice.queued')
    : sp.export === 'running' ? t('breakdownReview.notice.running')
    : sp.export === 'installing' ? t('breakdownReview.notice.installing')
    : sp.export === 'empty' ? t('breakdownReview.notice.empty')
    : sp.export === 'tooLarge' ? t('breakdownReview.notice.tooLarge')
    : sp.export === 'unavailable' ? t('breakdownReview.notice.unavailable') : null;
  const selectedHref = selectedEmp && !range.refusal
    ? `/attendance/breakdown/export?${new URLSearchParams({ emp: selectedEmp, from, to }).toString()}`
    : null;
  const refreshHref = `/attendance/breakdown?${new URLSearchParams({ ...(selectedEmp ? { emp: selectedEmp } : {}), from, to }).toString()}`;

  const DASH = '—';
  const th = 'whitespace-nowrap px-2 py-2 font-medium';
  const thNum = `${th} text-right`;
  const td = 'whitespace-nowrap px-2 py-2 text-muted-foreground';
  const tdNum = `${td} text-right tabular-nums`;
  const dl = 'grid grid-cols-[minmax(10rem,auto)_1fr] gap-x-4 gap-y-1 text-xs';
  const dt = 'text-muted-foreground';
  const dd = 'tabular-nums text-foreground';
  /**
   * Sticky identity columns. A transparent sticky cell shows the scrolled content underneath, so each
   * carries the surface colour of the row it belongs to.
   *
   * f728826a — THE OFFSETS ARE NO LONGER TYPED. They were `left-0` / `left-[7rem]` / `left-[19rem]` with
   * no width set on any of the three, so the assumed edges and the real ones drifted apart and the frozen
   * columns overlapped. Width and offset now come from one declaration; see lib/sticky-columns.ts.
   *
   * 67038202 — THEY STAY FIXED ONLY WHERE THE TABLE HAS 36rem OR MORE (`@xl`, measured on the box around the
   * table). The three are 27rem wide: on a phone, a tablet, or a small laptop with the employee list open they
   * lay over everything else, and nobody could open or read Details. In a narrower box they scroll with the table.
   */
  const STICKY = placeStickyColumns([
    { key: 'employeeId', rem: 7 },
    { key: 'employeeName', rem: 12 },
    { key: 'date', rem: 8 },
  ]);
  const stick = (head: boolean) =>
    `z-10 whitespace-nowrap px-2 py-2 @xl:sticky ${head ? 'bg-muted font-medium' : 'bg-card'}`;
  /** The name is the one identity column that overruns: clip it in its OWN cell, full value on hover. */
  const stickClip = (head: boolean) => `${stick(head)} overflow-hidden text-ellipsis`;

  /** One day's working, sections A–E, from the stored results only. A dash means the section does not apply. */
  const details = (d: BreakdownDay) => {
    const ot = d.overtime;
    return (
      <div className="w-[44rem] max-w-[80vw] space-y-3 whitespace-normal py-2 text-left">
        <section>
          <h4 className="text-xs font-semibold text-foreground">{t('breakdownReview.sectionA')}</h4>
          <dl className={dl}>
            <dt className={dt}>{t('breakdownReview.col.dayType')}</dt><dd className={dd}>{dayTypeText[d.dayType]}</dd>
            {d.dayAlso && <><dt className={dt}>{t('breakdownReview.col.dayAlso')}</dt><dd className={dd}>{t('breakdownReview.alsoReference', {text: dayAlsoText(d, rt)})}</dd></>}
            <dt className={dt}>{t('breakdownReview.col.shift')}</dt><dd className={dd}>{d.shiftCode ?? DASH}</dd>
            <dt className={dt}>{t('breakdownReview.col.normalHours')}</dt><dd className={dd}>{fmtMin(d.normalMinutes)}</dd>
            <dt className={dt}>{t('breakdownReview.col.actualHours')}</dt><dd className={dd}>{fmtMin(d.workedMinutes)}</dd>
            <dt className={dt}>{t('breakdownReview.col.break')}</dt><dd className={dd}>{d.traced ? fmtMin(d.breakMinutes) : notRecordedText}</dd>
            <dt className={dt}>{t('breakdownReview.col.graceLate')}</dt><dd className={dd}>{d.traced ? fmtMin(d.lateGraceMinutes) : notRecordedText}</dd>
            <dt className={dt}>{t('breakdownReview.col.graceEarlyOut')}</dt><dd className={dd}>{d.traced ? fmtMin(d.earlyOutGraceMinutes) : notRecordedText}</dd>
            <dt className={dt}>{t('breakdownReview.col.incomplete')}</dt><dd className={dd}>{d.incomplete ? t('breakdownReview.yes') : t('breakdownReview.no')}</dd>
            <dt className={dt}>{t('breakdownReview.col.absent')}</dt><dd className={dd}>{d.absent ? t('breakdownReview.yes') : t('breakdownReview.no')}</dd>
          </dl>
        </section>
        <section>
          <h4 className="text-xs font-semibold text-foreground">{t('breakdownReview.sectionB')}</h4>
          {ot.kind === 'none' ? <p className="text-xs text-muted-foreground">{t('breakdownReview.overtimeNone')}</p>
            : ot.kind === 'not_recorded' ? <p className="text-xs italic text-muted-foreground">{t('breakdownReview.overtimeNotRecorded')}</p>
            : ot.kind === 'legacy' ? (
              <div className="space-y-1">
                <dl className={dl}>
                  <dt className={dt}>{t('breakdownReview.col.otActual')}</dt><dd className={dd}>{fmtMin(ot.actualMinutes)}</dd>
                  <dt className={dt}>{t('breakdownReview.col.otFlat')}</dt><dd className={dd}>{fmtMin(ot.byRate.flat)}</dd>
                  <dt className={dt}>{t('breakdownReview.col.ot00')}</dt><dd className={dd}>{fmtMin(ot.byRate.ot00)}</dd>
                  <dt className={dt}>{t('breakdownReview.col.ot10')}</dt><dd className={dd}>{fmtMin(ot.byRate.ot10)}</dd>
                  <dt className={dt}>{t('breakdownReview.col.ot15')}</dt><dd className={dd}>{fmtMin(ot.byRate.ot15)}</dd>
                  <dt className={dt}>{t('breakdownReview.col.ot20')}</dt><dd className={dd}>{fmtMin(ot.byRate.ot20)}</dd>
                  <dt className={dt}>{t('breakdownReview.col.ot30')}</dt><dd className={dd}>{fmtMin(ot.byRate.ot30)}</dd>
                  <dt className={dt}>{t('breakdownReview.col.otOther')}</dt>
                  <dd className={dd} data-ot-other-rate="">{ot.byRate.other ? t('otOtherRateValue', { minutes: fmtMin(ot.byRate.other.minutes), rates: ot.byRate.other.rates.map((rate) => formatOtRate(rate)).join(', ') }) : DASH}</dd>
                  <dt className={dt}>{t('breakdownReview.col.otAmount')}</dt><dd className={dd}>{t('breakdownReview.pricedAtPayroll')}</dd>
                </dl>
                <p className="text-xs text-muted-foreground">{t('breakdownReview.overtimeLegacyNote')}</p>
              </div>
            ) : (
              <dl className={dl}>
                <dt className={dt}>{t('breakdownReview.col.otPattern')}</dt>
                <dd className={dd}>{ot.patternName ? (ot.patternVersion !== null ? t('breakdownReview.patternVersion', { name: ot.patternName, version: ot.patternVersion }) : ot.patternName) : notRecordedText}</dd>
                <dt className={dt}>{t('breakdownReview.col.otActual')}</dt><dd className={dd}>{fmtMin(ot.actualMinutes)}</dd>
                <dt className={dt}>{t('breakdownReview.col.otEligible')}</dt><dd className={dd}>{minutesText(ot.eligible)}</dd>
                <dt className={dt}>{t('breakdownReview.col.otApproved')}</dt><dd className={dd}>{minutesText(ot.approved)}</dd>
                <dt className={dt}>{t('breakdownReview.eligibility')}</dt><dd className={dd}>{outcomeText[ot.outcome]}</dd>
                <dt className={dt}>{t('breakdownReview.approvalLabel')}</dt><dd className={dd}>{approvalText[ot.approvalStatus] ?? approvalText.unknown}</dd>
                {ot.minuteDeduction && <>
                  <dt className={dt}>{t('breakdownReview.col.otDeduction')}</dt>
                  <dd className={dd} data-overtime-deduction="">{ot.minuteDeduction.deducted}<span className="block text-muted-foreground">{overtimeDeductionText(tDeduction, ot.minuteDeduction, ot.payable.state === 'known' ? Number(ot.payable.text) : null)}</span></dd>
                </>}
                <dt className={dt}>{t('breakdownReview.col.otPayable')}</dt><dd className={`${dd} font-medium`}>{minutesText(ot.payable)}</dd>
                {ot.lines === 'hidden' ? (
                  <><dt className={dt}>{t('breakdownReview.col.payItemName')}</dt><dd className={dd}>{hiddenText}</dd></>
                ) : ot.lines.length === 0 ? (
                  <><dt className={dt}>{t('breakdownReview.col.payItemName')}</dt><dd className={dd}>{t('breakdownReview.noLines')}</dd></>
                ) : ot.lines.map((line, i) => (
                  <div key={i} className="contents">
                    <dt className={dt}>{t('breakdownReview.col.payItemName')}</dt>
                    <dd className={dd}>
                      {line.payItemCode} — {line.payItemName}
                      {line.quantity ? ` · ${line.quantity.value} ${unitText[line.quantity.unit]}` : ''}
                      {' · '}{moneyText(line.amount, rt)}
                    </dd>
                  </div>
                ))}
                <dt className={dt}>{t('breakdownReview.col.otPosting')}</dt>
                <dd className={dd}>{ot.settlement === 'toil' ? t('breakdownReview.toil') : postingText(ot.posting, rt)}{ot.posting.state === 'sent' ? ` · ${ot.posting.payMonth}` : ''}</dd>
              </dl>
            )}
        </section>
        <section>
          <h4 className="text-xs font-semibold text-foreground">{t('breakdownReview.sectionC')}</h4>
          {d.allowances.length === 0 ? <p className="text-xs text-muted-foreground">{t('breakdownReview.allowanceNone')}</p> : (
            <>
              <ul className="space-y-0.5 text-xs">
                {d.allowances.map((a, i) => (
                  <li key={i}>
                    {t('breakdownReview.allowancePeriod', { code: a.code, name: a.name, from: fmtDayDate(a.periodFrom, locale), to: fmtDayDate(a.periodTo, locale) })}
                    {': '}<span className="font-medium text-foreground">{a.counted ? t('breakdownReview.counted') : t('breakdownReview.notCounted')}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{t('breakdownReview.allowancePeriodNote')}</p>
            </>
          )}
        </section>
        <section>
          <h4 className="text-xs font-semibold text-foreground">{t('breakdownReview.sectionD')}</h4>
          <p className="text-xs text-muted-foreground">
            {!d.absence.absent ? t('breakdownReview.absenceNotAbsent')
              : d.absence.policyDeducts ? t('breakdownReview.absencePolicyDeducts') : t('breakdownReview.absencePolicyNoDeduct')}
          </p>
        </section>
        <section>
          <h4 className="text-xs font-semibold text-foreground">{t('breakdownReview.sectionE')}</h4>
          <p className="text-xs text-muted-foreground">
            {review.periods.some((p) => p.kind === 'formula' && p.periodFrom <= d.date && d.date <= p.periodTo)
              ? t('breakdownReview.formulaSee') : t('breakdownReview.formulaNone')}
          </p>
        </section>
        {payResults.length > 0 && <section>
          <h4 className="mb-1 text-xs font-semibold text-foreground">{t('payResults.dailyTitle')}</h4>
          <AttendancePayLines day={payByDate.get(d.date) ?? null} clock={{ in: d.checkIn, out: d.checkOut, start: d.row.shiftStart?.slice(0, 5) ?? null, end: d.row.shiftEnd?.slice(0, 5) ?? null }} />
        </section>}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[120rem] space-y-6">
      <PageHeader title={t('breakdownTitle')} description={t('breakdownDescription')} />

      {/**
       * f728826a (r320) — THE EMPLOYEE PANEL, and it is a MOUNT rather than a design. This is the same
       * component Payroll › Transaction View uses — the screen the reporter pointed at — already shared by
       * five screens, so this one cannot drift into a sixth slightly different picker. It owns the grid,
       * because collapsing the panel has to give its width to the table beside it.
       *
       * `selectParam="emp"` keeps this screen's existing query parameter, so a bookmark or a link somebody
       * already has still opens the person it always did; and `preserve` carries the date range across a
       * switch, which is the reporter's "move between employees without leaving the screen".
       *
       * ⚠️ EVERY LABEL IS PRE-TRANSLATED. A translator closure passed from this server component into that
       * client one returns a 500 on every request while tsc, the suite and a render check all stay green —
       * the component's own LABELS note records it.
       */}
      <CollapsibleEmployeePanel
        defaultOpen={panelDefaultOpen}
        cookieKey={PANEL_COOKIE}
        title={t('breakdownTitle')}
        hideLabel={t('panel.hide')}
        showLabel={t('panel.show')}
        detailHeader={
          selected ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-2">
              <EmployeeName
                code={selected.employeeCode}
                name={selected.name}
                className="text-sm font-semibold text-foreground"
              />
            </div>
          ) : undefined
        }
        panel={
          <Card className="p-4">
            <h2 className="text-sm font-semibold">{t('panel.heading')}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t('panel.hint')}</p>
            <div className="mt-3">
              <EmployeeScopePanel
                remote={{initial:choices}}
                selectedId={selectedEmp ?? null}
                basePath="/attendance/breakdown"
                selectParam="emp"
                preserve={{ from, to }}
              />
            </div>
          </Card>
        }
      >
      {/* The date range moved OUT of the old filter row and in beside the person, which is the reporter's
          point 2. It keeps its own GET form: `from`/`to` are parsed and defaulted server-side above, and
          moving the controls must not grow a second definition of what a valid range is. */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <form method="get" className="flex flex-wrap items-end gap-2">
          {/* The employee rides the URL now, chosen in the panel — carried here so submitting the dates
              cannot silently clear the selection. */}
          {selectedEmp && <input type="hidden" name="emp" value={selectedEmp} />}
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('filters.dateFrom')}
            <input type="date" name="from" defaultValue={from} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('filters.dateTo')}
            <input type="date" name="to" defaultValue={to} className={inputCls} />
          </label>
          <Button type="submit">{t('breakdownView')}</Button>
        </form>
        {/* 383bf151 — Export: Selected employee downloads at once; All employees is prepared in the background. */}
        <AttendanceBreakdownExportMenu
          action={startAttendanceBreakdownExportAction}
          selectedHref={selectedHref}
          emp={selectedEmp ?? null}
          from={from}
          to={to}
          labels={{
            button: t('breakdownReview.export.button'),
            selected: t('breakdownReview.export.selected'),
            all: t('breakdownReview.export.all'),
            allHint: t('breakdownReview.export.allHint'),
          }}
        />
      </div>

      {noticeKey && <Card role="status" className="p-4 text-sm text-muted-foreground">{noticeKey}</Card>}

      {files.length > 0 && (
        <Card className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('breakdownReview.files.title')}</h2>
            <a href={refreshHref} className="text-xs font-medium text-primary hover:underline">{t('breakdownReview.files.refresh')}</a>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t('breakdownReview.files.hint')}</p>
          <ul className="mt-2 divide-y divide-border text-sm">
            {files.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="tabular-nums">
                  {file.from && file.to ? t('breakdownReview.files.range', { from: fmtDayDate(file.from, locale), to: fmtDayDate(file.to, locale) }) : DASH}
                  {file.rows !== null && <span className="ml-2 text-xs text-muted-foreground">{t('breakdownReview.files.rows', { count: file.rows })}</span>}
                </span>
                {file.state === 'completed' ? (
                  <a href={`/attendance/breakdown/exports/${file.id}`} download className="text-xs font-medium text-primary hover:underline">{t('breakdownReview.files.download')}</a>
                ) : file.state === 'failed' ? (
                  <span className="text-xs text-rose-600 dark:text-rose-400" title={file.reason ?? undefined}>{t('breakdownReview.files.failed')}</span>
                ) : file.state === 'cancelled' ? (
                  <span className="text-xs text-muted-foreground">{t('breakdownReview.files.cancelled')}</span>
                ) : (
                  <span className="text-xs text-muted-foreground">{t('breakdownReview.files.preparing')}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!selectedEmp ? (
        <Card className="p-6 text-sm text-muted-foreground">{t('breakdownPickEmployee')}</Card>
      ) : rangeError ? (
        <Card role="alert" className="p-6 text-sm text-muted-foreground">{rangeError}</Card>
      ) : (
        <>
        {/* 383bf151 — the period summary: results Payroll works out once per period, never split across days. */}
        <AttendanceBreakdownPeriodSummary periods={review.periods} amountsHidden={amountsHidden} />
        <Card className="overflow-hidden">
          <div className="border-b border-border px-4 py-3 text-sm font-medium">
            {selected ? `${selected.employeeCode ? `${selected.employeeCode} — ` : ''}${selected.name}` : DASH}
            <span className="ml-2 font-normal text-muted-foreground">
              {fmtDayDate(from, locale)} – {fmtDayDate(to, locale)}
            </span>
          </div>
          <Pager
            hrefFor={(p) => {
              const q = new URLSearchParams();
              if (selectedEmp) q.set('emp', selectedEmp);
              q.set('from', from);
              q.set('to', to);
              q.set('page', String(p));
              return `/attendance/breakdown?${q.toString()}`;
            }}
            state={pgState}
          />
          {/* The TABLE scrolls, never the page — the rule test/leave-inquiry-layout.test.ts states for the
              inquiry tables, and the reason this screen can afford its width at all. The box takes its width from
              the card, never from the table, so the fixed columns can ask it how much room there is. */}
          <div className="@container overflow-x-auto">
            {/* f728826a — `w-max` sizes the table to what its columns actually need instead of squeezing them
                  into the viewport; `min-w-full` still fills a wide screen. */}
            <table className="w-max min-w-full text-sm">
              <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className={stick(true)} style={STICKY[0].style}>{t('colEmployeeId')}</th>
                  <th className={stick(true)} style={STICKY[1].style}>{t('colEmployeeName')}</th>
                  <th className={stick(true)} style={STICKY[2].style}>{t('colDate')}</th>
                  <th className={th}>{t('breakdownReview.details')}</th>
                  <th className={th}>{t('colDay')}</th>
                  <th className={th}>{t('breakdownReview.col.dayType')}</th>
                  <th className={th}>{t('breakdownReview.col.dayAlso')}</th>
                  <th className={th}>{t('colShiftCode')}</th>
                  <th className={th}>{t('colScheduleSource')}</th>
                  <th className={th}>{t('colCheckIn')}</th>
                  <th className={th}>{t('colCheckOut')}</th>
                  <th className={thNum}>{t('colActualHours')}</th>
                  <th className={thNum}>{t('breakdownReview.col.normalHours')}</th>
                  <th className={thNum}>{t('colBreakTaken')}</th>
                  <th className={thNum}>{t('colLateness')}</th>
                  <th className={thNum}>{t('colEarlyOut')}</th>
                  <th className={thNum}>{t('breakdownReview.col.graceLate')}</th>
                  <th className={thNum}>{t('colUnder')}</th>
                  <th className={th}>{t('breakdownReview.col.incomplete')}</th>
                  <th className={th}>{t('colStatus')}</th>
                  <th className={thNum}>{t('colOtTotal')}</th>
                  <th className={th}>{t('punchTrail')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dayPage.length === 0 && (
                  <tr>
                    <td colSpan={22} className="px-4 py-8 text-center text-muted-foreground">
                      {t('noRecords')}
                    </td>
                  </tr>
                )}
                {dayPage.map((r) => {
                  // The sanctioned reader. `unavailable` is a real answer — a day the engine never traced —
                  // and it is printed as such rather than as an empty cell.
                  const ex = explainAttendanceDay(r.calcTrace);
                  const sched = ex.kind === 'explained' ? ex.schedule : null;
                  const trail = r.attendanceId ? (punchesByAttendance.get(r.attendanceId) ?? []) : [];
                  const noTrace = <span className="italic">{t('breakdownNoTrace')}</span>;
                  const day = reviewByDate.get(r.date);
                  const status = day?.status;
                  return (
                    // Atelier centres every cell, so beside open Details the ID, the name and the date stood far below the screen.
                    <tr key={r.date} className="align-top hover:bg-muted/40 [&:has(details[open])>td]:align-top!">
                      <td className={stick(false)} style={STICKY[0].style}>{r.employeeCode ?? DASH}</td>
                      <td className={stickClip(false)} style={STICKY[1].style} title={r.name}>
                        {r.name}
                      </td>
                      <td className={`${stick(false)} tabular-nums`} style={STICKY[2].style}>
                        {fmtDayDate(r.date, locale)}
                      </td>
                      <td className={td}>
                        {day ? (
                          <details>
                            <summary className="cursor-pointer rounded-sm text-xs font-medium text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                              {t('breakdownReview.details')}
                            </summary>
                            {details(day)}
                          </details>
                        ) : DASH}
                      </td>
                      <td className={td}>{fmtDayName(r.date, locale)}</td>
                      <td className={td}>{day ? dayTypeText[day.dayType] : DASH}</td>
                      <td className={td}>{day?.dayAlso ? dayAlsoText(day, rt) : DASH}</td>
                      <td className={td}>{r.shiftCode ?? DASH}</td>
                      <td className={td}>{sched ? (sched.source ?? DASH) : noTrace}</td>
                      <td className={`${td} tabular-nums`}>{r.checkInAt?.slice(0, 5) ?? DASH}</td>
                      <td className={`${td} tabular-nums`}>{r.checkOutAt?.slice(0, 5) ?? DASH}</td>
                      <td className={tdNum}>{fmtMin(r.workedMinutes)}</td>
                      <td className={tdNum}>{fmtMin(r.scheduledMinutes)}</td>
                      {/* `breakSpanned` null means no break WINDOW was declared and the legacy 6-hour cliff
                          decided it instead — a real difference in how the figure was reached, which the
                          trace records and this column must not flatten into a 0. */}
                      <td className={tdNum}>{sched ? fmtMin(sched.breakSpanned) : noTrace}</td>
                      <td className={tdNum}>{fmtMin(r.lateMinutes)}</td>
                      <td className={tdNum}>{fmtMin(r.earlyOutMinutes)}</td>
                      <td className={tdNum}>
                        {day?.traced ? t('breakdownReview.graceValue', { late: fmtMin(day.lateGraceMinutes), early: fmtMin(day.earlyOutGraceMinutes) }) : noTrace}
                      </td>
                      <td className={tdNum}>{fmtMin(r.underMinutes)}</td>
                      <td className={td}>{day?.incomplete ? t('breakdownReview.yes') : DASH}</td>
                      <td className={td}>
                        {status ? (
                          <span className={status === 'absent' ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-foreground'}>
                            {statusText[status]}
                          </span>
                        ) : DASH}
                      </td>
                      <td className={`${tdNum} font-medium text-foreground`}><FormulaOvertimeDuration record={r.formulaOvertime} legacyMinutes={r.otMinutes}/></td>
                      <td className={`${td} tabular-nums`}>
                        {trail.length > 0
                          ? trail.map((p: { punchAt: string }) => p.punchAt.slice(0, 5)).join(' · ')
                          : DASH}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
        </>
      )}
      </CollapsibleEmployeePanel>
    </div>
  );
}
