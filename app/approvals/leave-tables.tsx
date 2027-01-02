import { Fragment, type ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  LeaveAttachmentCell,
  LeaveDaysCell,
  LeaveEmployeeCell,
  LeaveTypeCell,
} from '@/components/leave/leave-request-cells';
import { AnnualReplacementBox } from '@/components/leave/annual-replacement-box';
import { LeaveResubmissionLine } from '@/components/leave/resubmission-line';
import { EmployeeCode } from '@/components/ui';
import type { ActionNavigation } from '@/lib/action-navigation';
import { approvalRowDomId } from '@/lib/approvals-focus';
import { formatDmy } from '@/lib/date-display';
import type { AnnualReplacementPreview } from '@/lib/leave-annual-replacement';
import type { ReplacementAudience } from '@/lib/leave-annual-replacement-words';
import { requestRefOf } from '@/lib/leave-credit-history';
import { durationLabel } from '@/lib/leave-duration';
// fef49b9a — the SHARED paid/unpaid derivation. The manager's list and the employee's own history must
// not each do their own subtraction; that is how two screens come to disagree about one request.
import { leaveDisplaySplit } from '@/lib/leave-split';
import type { LeaveResubmissionNote } from '@/packs/leave/service';
import { BulkRowCheckbox, BulkSectionSelectAll } from './bulk-selection';
import type { NavParams } from './decide-buttons';
import type { DecisionFields } from './decision-gate';
import { LeaveDateBreakdown, type LeaveDateRow } from './leave-date-breakdown';
import { LeaveDecideControls } from './leave-decide-controls';
import type { LeaveApprovalRow, LeaveCancellationApprovalRow } from './outside-rows';

/**
 * THE TWO LEAVE TABLES OF AN APPROVER (8c6b510b): the leave requests and the leave cancellations that wait for a decision.
 * Approvals (app/approvals/page.tsx) and Leave › HR › Approve on Behalf (app/leave/on-behalf/approve/page.tsx) draw both, so
 * a person who decides for an approver sees what that approver sees. The page reads the rows and says who may decide them:
 * `action` is what the last column holds, `selectable` which rows have a tick box.
 */

/** The words of both tables and of their buttons. */
export async function leaveTableTexts() {
  const [t, tLeave, tOnBehalf, tChain, locale] = await Promise.all([
    getTranslations('approvals'), getTranslations('leave'), getTranslations('leaveOnBehalf'), getTranslations('leaveApproval'), getLocale(),
  ]);
  // The step's own name, as the approval template names it. A request without steps waits for the direct manager.
  const stepNames: Partial<Record<string, string>> = {
    direct_manager: t('stageManager'),
    manager_manager: tChain('managerManager'),
    third_level_manager: tChain('thirdLevelManager'),
    fourth_level_manager: tChain('fourthLevelManager'),
    fifth_level_manager: tChain('fifthLevelManager'),
    department_head: tChain('departmentHead'),
    business_unit_head: tChain('businessUnitHead'),
    hr_admin: t('stageHr'),
    hr_manager: tChain('hrManager'),
    payroll: tChain('payroll'),
    custom_role: tChain('customRole'),
    specific_employee: t('stageSelectedEmployee'),
  };
  const stageLabel = (kind: string | null) => stepNames[kind ?? 'direct_manager'] ?? t('stageHr');
  return {
    t, tLeave, tOnBehalf, locale, stageLabel,
    /** Whose turn it is. A level that asks everybody at once names all who have not answered (bf9cab9e). */
    waitingLabel: (r: { currentStepKind: string | null; openStepKinds: string[] }) =>
      r.openStepKinds.length > 1 ? new Intl.ListFormat(locale, { type: 'conjunction' }).format(new Set(r.openStepKinds.map(stageLabel))) : stageLabel(r.currentStepKind),
    // Partial Leave Approval (0131): leave reject requires a reason — its own label set for the textarea.
    decideLabels: { approve: t('approve'), reject: t('reject'), rejectReason: t('rejectReasonPlaceholder') },
    // Partial Leave Approval — single-request model (ADR-0068): the Review dates window's label set.
    dateLabels: {
      viewDateBreakdown: t('viewDateBreakdown'),
      dateBreakdown: t('dateBreakdown'),
      dateColumn: t('date'),
      dayColumn: t('dayColumn'),
      daysColumn: t('daysColumn'),
      decisionColumn: t('decisionColumn'),
      reasonColumn: t('reasonColumn'),
      approve: t('approve'),
      reject: t('reject'),
      rejectReason: t('rejectReasonPlaceholder'),
      submitDecisions: t('submitDecisions'),
      statusPending: t('dateStatus.pending'),
      statusApproved: t('dateStatus.approved'),
      statusRejected: t('dateStatus.rejected'),
      employeeRemark: t('employeeRemark'),
      closeDialog: t('closeDialog'),
    },
  };
}
export type LeaveTableTexts = Awaited<ReturnType<typeof leaveTableTexts>>;

/** The buttons of a leave request for the person who decides it. `dates` are its date rows, none for an ordinary request. `on`
 *  is Approve on Behalf: its own two actions, with the approver and the step the decision is for as hidden fields. */
export function LeaveRequestDecision({ row, dates, texts, nav, recommendationRecordId, on }: {
  row: Pick<LeaveApprovalRow, 'id' | 'employeeRemark' | 'reason'>;
  dates: LeaveDateRow[] | undefined;
  texts: LeaveTableTexts;
  /** Where the page comes back to after a decision: the same category and order. */
  nav: NavParams;
  recommendationRecordId?: string;
  on?: { whole: LeaveDecisionAction; dates: LeaveDecisionAction; fields: DecisionFields };
}) {
  return (dates?.length ?? 0) > 0 ? (
    // Partial Leave Approval — single-request model (ADR-0068): this request has per-date
    // sub-rows → an explicit "Review dates" action (d6429eb4 renamed the LABEL only; the
    // key `viewDateBreakdown` and the flow are untouched) opens the per-date decision
    // MODAL (R18 7e532d23 — reporter's expected UX; one inbox row, one batch submit).
    <div className="flex justify-end">
      <LeaveDateBreakdown
        requestId={row.id}
        dates={on ? dates!.map((d) => ({ ...d, shown: formatDmy(d.leaveDate) })) : dates!}
        locale={texts.locale}
        remark={row.employeeRemark || row.reason}
        labels={texts.dateLabels}
        nav={nav}
        recommendationRecordId={recommendationRecordId}
        {...(on ? { action: on.dates, fields: on.fields } : {})}
      />
    </div>
  ) : (
    // Ordinary request (no per-date rows): one approve/reject control (reject requires a reason).
    <LeaveDecideControls id={row.id} labels={texts.decideLabels} nav={nav} recommendationRecordId={recommendationRecordId}
      {...(on ? { action: on.whole, fields: on.fields } : {})} />
  );
}
export type LeaveDecisionAction = (formData: FormData) => Promise<ActionNavigation>;

/** An ISO day as the page writes it. */
type ShownDate = (iso: string) => ReactNode;
const asStored: ShownDate = (iso) => iso;

export function LeaveRequestsTable({ rows, texts, unpaidTypeName, earlierApplications, replacements, readAs, selectable, action, below, date = asStored, daysNote }: {
  rows: readonly LeaveApprovalRow[];
  texts: LeaveTableTexts;
  /** The tenant's own name for unpaid leave, when it has the type. */
  unpaidTypeName: string | undefined;
  /** c507f512: how the earlier application of a resubmission ended, by the resubmission's id. */
  earlierApplications: ReadonlyMap<string, LeaveResubmissionNote>;
  /** a57a182b: the approved Annual Leave a request takes dates from once it is approved, by request. Said before the decision. */
  replacements: ReadonlyMap<string, AnnualReplacementPreview>;
  /** Who reads a row that is not the reader's to decide. Everybody is its approver where this is left out. */
  readAs?: (row: LeaveApprovalRow) => ReplacementAudience;
  selectable: (row: LeaveApprovalRow) => boolean;
  action: (row: LeaveApprovalRow) => ReactNode;
  /** A table row under the request, as wide as the table (8 columns). */
  below?: (row: LeaveApprovalRow) => ReactNode;
  date?: ShownDate;
  /** A line under the number of days. */
  daysNote?: (row: LeaveApprovalRow) => string | null;
}) {
  const { t, tLeave, tOnBehalf, stageLabel } = texts;
  return (
    rows.length === 0 ? (
      <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingLeave')}</p>
    ) : (
      // Measured by the box under a request (a57a182b), which is as wide as what shows of the table.
      <div className="@container">
      <div className="overflow-x-auto" data-approvals-table-scroll="">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="w-8 px-4 py-2">
              <BulkSectionSelectAll type="leave" />
            </th>
            <th className="px-4 py-2 font-medium">{t('code')}</th>
            <th className="px-4 py-2 font-medium">{t('employee')}</th>
            <th className="px-4 py-2 font-medium">{t('type')}</th>
            <th className="px-4 py-2 font-medium">{t('dates')}</th>
            <th className="px-4 py-2 text-right font-medium">{t('days')}</th>
            {/* 33bf1a2d: Attachment — whether the employee filed a supporting document, so the approver
                can open it without first drilling into the request. */}
            <th className="px-4 py-2 font-medium">{t('attachment')}</th>
            <th className="px-4 py-2 text-right font-medium" data-tour="approvals-decide">
              {t('action')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <Fragment key={r.id}>
            {/* a34eedde: stable per-row DOM id so the arrival island can flash the exact request
                a calendar pill deep-linked to (hash `approvals-leave--<id>`). */}
            <tr id={approvalRowDomId(r.id)} tabIndex={-1} className="scroll-mt-24">
              <td className="px-4 py-2.5">{selectable(r) && <BulkRowCheckbox id={r.id} type="leave" />}</td>
              <td className="px-4 py-2.5">
                <EmployeeCode code={r.employeeCode} />
              </td>
              {/* 33bf1a2d: the SHARED employee cell (avatar + name), same as My Leave → Requests. The
                  /personnel link is Approval Items' own — an approver checking history — and stays. */}
              <td className="px-4 py-2.5">
                <LeaveEmployeeCell
                  name={r.employee}
                  href={r.outsideCompany ? undefined : `/personnel/${r.employmentId}`}
                  linkTitle={t('viewHistory')}
                  company={r.outsideCompany}
                />
              </td>
              <td className="px-4 py-2.5 text-muted-foreground">
                {/* 33bf1a2d: the SHARED leave-type chip. Emergency Leave (0106) — EL children are
                    ordinary ANNUAL/UNPAID requests sharing a parent_group_id; the tag rides on the
                    shared cell so both surfaces show the two halves as one EL. */}
                <LeaveTypeCell
                  typeCode={r.typeCode}
                  typeName={r.leaveType}
                  groupLabel={r.isEmergencyGroup ? tLeave('emergency.groupLabel') : null}
                >
                  {/* Phase-B #13 (ADR-0062): the EA s.37 paid-allowance decision for a maternity request.
                      FALSE ⇒ the allowance was withheld → the 98-day leave is granted UNPAID (with a reason);
                      TRUE ⇒ paid; NULL on a maternity row ⇒ inputs unconfirmed → defaulted to paid.
                      Approver-only context, so it rides as a child rather than forking the shared cell. */}
                  {r.typeCode === 'MATERNITY' && !r.outsideCompany && (
                    <div className="mt-0.5 text-xs">
                      {r.allowanceEligible === false ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          {tLeave('maternity.allowanceWithheld', {
                            reason: tLeave(`maternity.reason.${r.maternityReason ?? 'qualifying_service'}`),
                          })}
                        </span>
                      ) : r.allowanceEligible === true ? (
                        <span className="text-muted-foreground">{tLeave('maternity.allowancePaid')}</span>
                      ) : (
                        <span className="text-muted-foreground">{tLeave('maternity.allowanceUnconfirmed')}</span>
                      )}
                    </div>
                  )}
                  {r.stepCount > 0 && (
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {r.openLevel ? t('askedTogether', r.openLevel) : <>{stageLabel(r.currentStepKind)} ·{' '}
                      {t('stepOfN', { n: (r.currentStepIndex ?? 0) + 1, total: r.stepCount })}</>}
                    </div>
                  )}
                </LeaveTypeCell>
              </td>
              <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                <time dateTime={r.startDate} className="whitespace-nowrap">{date(r.startDate)}</time>{' → '}<time dateTime={r.endDate} className="whitespace-nowrap">{date(r.endDate)}</time>
                {/* R17 600be8ac ask #1: surface the applicant's own words so the approver's summary shows
                    WHY the leave was requested, not just the dates. Prefer the mandatory remark, else reason. */}
                {(r.employeeRemark || r.reason) && (
                  <div className="mt-0.5 max-w-[16rem] whitespace-normal text-xs text-muted-foreground/80">
                    <span className="font-medium text-foreground/60">{t('employeeRemark')}:</span>{' '}
                    {r.employeeRemark || r.reason}
                  </div>
                )}
                {/* 60c7dca0 — filed for the employee by someone else (Leave › Request on Behalf). */}
                {r.submittedByName && (
                  <div className="mt-0.5 max-w-[16rem] whitespace-normal text-xs text-muted-foreground/80" data-submitted-on-behalf>
                    {tOnBehalf('submittedOnBehalfBy', { name: r.submittedByName })}
                  </div>
                )}
                {(r.resubmittedFrom || r.resubmittedFromId) && (
                  <LeaveResubmissionLine reference={r.resubmittedFrom ?? requestRefOf(r.resubmittedFromId!)} outcome={earlierApplications.get(r.id)?.outcome} />
                )}
              </td>
              {/* 33bf1a2d: the SHARED days cell — day count + the ADR-0048 duration label (which the
                  approver did NOT get before: a half-day request read as a bare "0.5") + the 0129
                  hourly window.
                  r80 follow-up: the applicant's remaining-balance sub-line (R23 2F-3, "13.5d left")
                  is GONE at the reporter's request — the Days column shows just the days. The balance
                  itself is untouched: it is still on the row's projection, still on the employee's
                  /personnel record one click away via the name link, and no calculation moved. */}
              <td className="px-4 py-2.5 text-right tabular-nums">
                <LeaveDaysCell
                  days={r.days}
                  durationSuffix={durationLabel(tLeave, r.durationType, r.hours, r.halfDayEdge)}
                  durationType={r.durationType}
                  fromTime={r.fromTime}
                  toTime={r.toTime}
                  // fef49b9a — so a manager sees what they are approving BEFORE opening it. It stays
                  // ONE request with one approve action; only the day breakdown is shown.
                  splitRows={leaveDisplaySplit({
                    leaveTypeName: r.leaveType,
                    days: r.days,
                    unpaidDays: r.unpaidDays,
                    unpaidTypeName,
                    unpaidFallbackLabel: tLeave('unpaidPortionLabel'),
                  })}
                />
                {daysNote?.(r) && <div className="mt-0.5 text-xs text-muted-foreground">{daysNote(r)}</div>}
              </td>
              {/* 33bf1a2d: Attachment. `hasDocument` is already part of the shared leave-request
                  projection in core/read.ts, so this column adds NO query and no per-row fetch. */}
              <td className="px-4 py-2.5">
                {r.outsideCompany && r.hasDocument ? (
                  // 10420: this approver is told that a document is attached; HR opens it.
                  <div className="text-xs" data-document-with-hr="">
                    <div>{t('documentAttached')}</div>
                    <div className="text-muted-foreground">{t('documentAskHr')}</div>
                  </div>
                ) : (
                <LeaveAttachmentCell
                  href={r.hasDocument ? `/me/leave/attachment/${r.id}?inline=1` : null}
                  label={t('viewDocument')}
                />
                )}
              </td>
              <td className="px-4 py-2.5">
                {action(r)}
              </td>
            </tr>
            {replacements.has(r.id) && (
              <tr data-replacement-row={r.id}>
                <td colSpan={8} className="px-4 pb-3 pt-2">
                  {/* The table is wider than a small screen and scrolls; the box stays in the part that shows, and as wide as it. */}
                  <AnnualReplacementBox className="sticky left-4 w-[calc(100cqw-2rem)] max-w-2xl" preview={replacements.get(r.id)} typeName={r.leaveType} audience={readAs?.(r) ?? 'approver'}
                    last={r.stepCount === 0 || r.currentStepIndex === r.stepCount - 1} />
                </td>
              </tr>
            )}
            {below?.(r)}
            </Fragment>
          ))}
        </tbody>
      </table>
      </div>
      </div>
    )
  );
}

/** Partial Leave Cancellation (ADR-0065): pending employee requests to give back a subset of approved leave dates. Each row
 *  shows the ORIGINAL dates, the date(s) to cancel (highlighted), the remaining dates, days, and reason. */
export function LeaveCancellationsTable({ rows, texts, selectable, action, date = asStored }: {
  rows: readonly LeaveCancellationApprovalRow[];
  texts: LeaveTableTexts;
  selectable: (row: LeaveCancellationApprovalRow) => boolean;
  action: (row: LeaveCancellationApprovalRow) => ReactNode;
  date?: ShownDate;
}) {
  const { t, tLeave, stageLabel } = texts;
  return (
    rows.length === 0 ? (
      <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingCancellations')}</p>
    ) : (
      <div className="overflow-x-auto" data-approvals-table-scroll="">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="w-8 px-4 py-2">
              <BulkSectionSelectAll type="leaveCancellation" />
            </th>
            <th className="px-4 py-2 font-medium">{t('code')}</th>
            <th className="px-4 py-2 font-medium">{t('employee')}</th>
            <th className="px-4 py-2 font-medium">{t('type')}</th>
            <th className="px-4 py-2 font-medium">{t('originalDates')}</th>
            <th className="px-4 py-2 font-medium">{t('datesToCancel')}</th>
            <th className="px-4 py-2 font-medium">{t('remainingDates')}</th>
            <th className="px-4 py-2 text-right font-medium">{t('days')}</th>
            <th className="px-4 py-2 text-right font-medium">{t('action')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((c) => (
            // a34eedde: same per-row DOM id convention for cancellation rows (hash
            // `approvals-leave-cancellation--<cancellationId>`).
            <tr key={c.id} id={approvalRowDomId(c.id)} tabIndex={-1} className="scroll-mt-24">
              <td className="px-4 py-2.5">
                {selectable(c) && <BulkRowCheckbox id={c.id} type="leaveCancellation" />}
              </td>
              <td className="px-4 py-2.5">
                <EmployeeCode code={c.employeeCode} />
              </td>
              {/* 33bf1a2d (r80 follow-up): the leave-CANCELLATION queue was left on the pre-r77 look —
                  a bare bold name and plain type text — while the leave-request table directly above it
                  had been restyled. Both queues now render the SAME shared cells, so the two tables on
                  this one screen match and can no longer drift apart. */}
              <td className="px-4 py-2.5">
                <LeaveEmployeeCell
                  name={c.employee}
                  href={c.outsideCompany ? undefined : `/personnel/${c.employmentId}`}
                  linkTitle={t('viewHistory')}
                  company={c.outsideCompany}
                />
              </td>
              <td className="px-4 py-2.5 text-muted-foreground">
                {/* A cancellation row carries no parent_group_id, so no Emergency Leave (0106) tag —
                    the chip + icon are the same palette (styleFor) as every other leave surface. */}
                <LeaveTypeCell typeCode={c.typeCode} typeName={c.leaveType}>
                  {/* r301 (83511d3b) — the leave's state while the cancellation waits, and the LEVEL it is
                      waiting at in the copy of the original request's approval chain (stepCount 0 ⇒ a
                      single-level chain, which has no level to show). */}
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="inline-flex rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-800 dark:bg-orange-500/10 dark:text-orange-400">
                      {tLeave('pendingCancellationStatus')}
                    </span>
                    {c.stepCount > 0 && (
                      <span>
                        {c.openLevel ? t('askedTogether', c.openLevel) : <>{stageLabel(c.currentStepKind)} ·{' '}
                        {t('stepOfN', { n: (c.currentStepIndex ?? 0) + 1, total: c.stepCount })}</>}
                      </span>
                    )}
                  </div>
                </LeaveTypeCell>
              </td>
              <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                {date(c.originalStart)} → {date(c.originalEnd)}
              </td>
              <td className="px-4 py-2.5">
                <div className="flex flex-wrap gap-1">
                  {c.cancelDates.map((d) => (
                    <span
                      key={d}
                      className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-amber-700 dark:bg-amber-500/10 dark:text-amber-400"
                    >
                      {date(d)}
                    </span>
                  ))}
                </div>
                {c.reason && <div className="mt-1 text-xs text-muted-foreground">{c.reason}</div>}
              </td>
              <td className="px-4 py-2.5 text-xs tabular-nums text-muted-foreground">
                {c.remainingDates.length > 0 ? c.remainingDates.map((d, index) => <Fragment key={d}>{index > 0 && ', '}{date(d)}</Fragment>) : '—'}
              </td>
              {/* The SHARED days cell. A cancellation has no duration type / hourly window of its own
                  (it gives back whole dates off an approved request), so it renders the day count and
                  nothing else — the same as every other Days column on this screen. */}
              <td className="px-4 py-2.5 text-right tabular-nums">
                <LeaveDaysCell days={c.requestedDays} />
              </td>
              <td className="px-4 py-2.5">
                {action(c)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    )
  );
}
