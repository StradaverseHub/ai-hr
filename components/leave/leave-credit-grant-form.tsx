'use client';
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { Combobox } from '@/components/ui/combobox';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { inputCls } from '@/components/ui';
import { SectionCard } from '@/components/ui/section-card';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { useUnsavedBackGuard, useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { isActionRedirect } from '@/lib/action-feedback-result';
import { inAppHref, splitActionFeedback } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { cn } from '@/lib/utils';
import type { ExtendedHoursTiers } from '@/lib/extended-hours';
import type { LeaveCreditClaimReviewAction } from '@/lib/leave-credit-claim-review';
import type { LeaveCreditDayFactsResult } from '@/lib/leave-credit-day-facts-result';
import {
  REPLACEMENT_CREDIT_HREF,
  type AttendanceRecordsView,
  type CreditDateView,
  type LeaveCreditGrantAnswer,
  type LeaveCreditGrantDayView,
  type LeaveCreditGrantFigure,
} from '@/lib/leave-credit-grant';
import { hrGrantExpiry } from '@/lib/replacement-credit-expiry';
import { DeclaredCreditTable } from './declared-credit-table';
import { LeaveCreditRequestTable, type LeaveCreditDayFacts, type LeaveCreditLeaveTypeView } from './leave-credit-request-table';
import { useAnswers, useRetryFocus } from './use-answers';

/**
 * What the server answers once HR picks an employee. Declared STRUCTURALLY rather than imported from the
 * leave engine: a client widget importing a core leave module is pack drift (test/leave-pack-drift), and only
 * the shape crosses the boundary. Mirrors core/toil.ts `LeaveCreditGrantContext`.
 */
export type LeaveCreditGrantContextView = {
  tiers: ExtendedHoursTiers;
  ordinaryDayAllowed: boolean;
  policyEnabled: boolean;
  firstSchedule: boolean;
  /** cc6006e7 · no current salary on record: the grant is refused until HR adds it. */
  salaryMissing?: boolean;
  allowFirstSchedule: boolean;
  ownRecord: boolean;
  /** 29246f3d stage 2, owner option (a) · the company's expiry rule (core/toil.ts `leaveCreditGrantContextTx`), for
   *  the per-row "already past its expiry" warning. Absent or null: no warning. */
  expiry?: {
    basis: 'approval_date' | 'worked_date' | 'applied_date';
    unit: 'days' | 'months' | 'fixed_date';
    days: number;
    months: number;
    /** cc6006e7 stage 3 · the fixed calendar date, null with the other units. */
    fixedMonth?: number | null;
    fixedDay?: number | null;
  } | null;
};

export type LeaveCreditGrantEmployee = { id: string; name: string; code: string | null; company: string };

export type LeaveCreditGrantActions = {
  save: (form: FormData) => Promise<LeaveCreditGrantAnswer>;
  context: (employmentId: string) => Promise<LeaveCreditGrantContextView | null>;
  day: (workedDate: string, employmentId: string) => Promise<LeaveCreditGrantDayView>;
  dayFacts: (workedDate: string, employmentId?: string) => Promise<LeaveCreditDayFactsResult<LeaveCreditDayFacts>>;
  claimReview: LeaveCreditClaimReviewAction;
  records: (workedDate: string, employmentId: string) => Promise<AttendanceRecordsView>;
};

/** Why the last save added nothing, or that nobody knows whether it did. */
type Refused = { error: string } | { figures: LeaveCreditGrantFigure[] } | 'uncertain';

const NO_FIGURES: readonly LeaveCreditGrantFigure[] = [];
/** View Attendance Records opens the day in a new tab: this page stays as it is. */
const staysHere = (link: HTMLAnchorElement) => link.target === '_blank';

/**
 * 3f49a779 · ADD REPLACEMENT CREDIT, the page (it was a pop-up until then): 1 Employee, 2 Dates worked, 3 Reason.
 *
 * The rows, their figures and what blocks them are `LeaveCreditRequestTable`, the component My Leave mounts, in its HR mode: one
 * form and one calculation (r406 952129bb). This holds what surrounds them: who the credit is for, that employee's own company
 * rules, the reason, saving and leaving.
 *
 * A NEW EMPLOYEE IS A NEW SET OF DATES: the rows are remounted per employee, so no fact, row or credit from one person is ever
 * shown against another. What that would lose is asked about first. The reason stays.
 *
 * NOTHING IS LOST: a refusal is shown beside the button with everything kept, and leaving asks first.
 *
 * TWO WAYS TO A NUMBER OF DAYS, one of them drawn (`daysByHr`): worked out from the times HR enters, or entered by HR
 * (08baa4ba, `DeclaredCreditTable`). Everything here is the same for both.
 *
 * NOT THE CONTROL. `grantLeaveCreditRows` works every row out again and refuses everything shown here; this only stops HR
 * filling in a form the save would refuse.
 */
export function LeaveCreditGrantForm({
  employees,
  today,
  replacementType,
  daysByHr,
  actions,
}: {
  /** In the order shown. */
  employees: readonly LeaveCreditGrantEmployee[];
  /** Today in the tenant's zone: the latest selectable date worked. */
  today: string;
  replacementType: LeaveCreditLeaveTypeView;
  /** 08baa4ba · given where HR enters the credited days themselves, with the read of attendance for all dates at once. Without it HR
   *  enters times. Decided on the server. */
  daysByHr?: { datesAction: (dates: string[], employmentId: string) => Promise<CreditDateView[]> };
  actions: LeaveCreditGrantActions;
}) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('replacementRequest');
  const errorText = useDatabaseErrorText();
  const showFeedback = useActionFeedbackToast();
  const router = useRouter();

  const [picked, setPicked] = useState('');
  const [reason, setReason] = useState('');
  /** Whether any date or time is typed: reported by the rows, which own them. */
  const [entered, setEntered] = useState(false);
  const [changingTo, setChangingTo] = useState<string | null>(null);
  const [askingToLeave, setAskingToLeave] = useState(false);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const [refused, setRefused] = useState<Refused | null>(null);
  /** Counts the refusals, so the same answer twice is still told twice. */
  const [refusals, setRefusals] = useState(0);
  const [saving, startSaving] = useTransition();
  const inFlight = useRef(false);

  // ── The employee ────────────────────────────────────────────────────────────────────────────────────────────────────
  const { answers, askAgain } = useAnswers(picked ? [picked] : [], actions.context);
  const answer = answers[picked];
  const context = answer?.value ?? null;
  const contextFailed = answer !== undefined && !answer.asking && context === null;
  const pickerBox = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLElement>(null);
  useEffect(() => {
    picker.current = pickerBox.current?.querySelector('button, input') ?? null;
  });
  const retryFocus = useRetryFocus(contextFailed, picker);
  const chosen = employees.find((e) => e.id === picked);
  // The rows open only once the employee's own context has arrived: their tiers decide every credit shown.
  const subject = context === null ? '' : picked;
  const agreementNeeded = context !== null && context.firstSchedule && context.allowFirstSchedule;
  const refusal =
    context === null ? null
    : context.ownRecord ? t('add.ownRecord')
    : !context.policyEnabled ? t('add.policyOff')
    : context.salaryMissing ? t('add.salaryMissing')
    : context.firstSchedule && !context.allowFirstSchedule ? t('add.firstScheduleBlocked')
    : null;
  const pick = (id: string) => {
    setPicked(id);
    setRefused(null);
  };

  // 29246f3d stage 2, owner option (a): the same arithmetic the grant freezes (lib/replacement-credit-expiry), run again for each
  // date as HR enters it. A warning only; the save still grants the credit.
  const rule = context?.expiry;
  const expiredNote = (workedDate: string) => {
    if (!rule || !/^\d{4}-\d{2}-\d{2}$/.test(workedDate)) return null;
    const { expiresOn, expired } = hrGrantExpiry(
      { expiryBasis: rule.basis, expiryUnit: rule.unit, expiryDays: rule.days, expiryMonths: rule.months, expiryFixedMonth: rule.fixedMonth, expiryFixedDay: rule.fixedDay },
      workedDate,
      today,
    );
    return expired ? t('add.expiredOnGrant', { date: formatDmy(expiresOn) }) : null;
  };

  // ── Leaving ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const unsaved = leavingTo === null && (picked !== '' || entered || reason !== '');
  const leaveQuestion = `${t('page.leaveTitle')} ${t('page.leaveBody')}`;
  useUnsavedChangesGuard(unsaved, leaveQuestion, staysHere);
  const extraEntry = useUnsavedBackGuard(unsaved, leaveQuestion);
  useEffect(() => {
    if (leavingTo === null) return;
    // Take the place of the extra Back entry, so Back from the list does not reopen this form twice.
    if (extraEntry.current) router.replace(leavingTo);
    else router.push(leavingTo);
  }, [leavingTo, router, extraEntry]);

  // ── Saving ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const refuse = (why: Refused) => {
    setRefused(why);
    setRefusals((n) => n + 1);
  };
  const save = (form: FormData) => {
    // Held from the first press until an answer that keeps HR here: a second press adds nothing.
    if (inFlight.current) return;
    inFlight.current = true;
    setRefused(null);
    startSaving(async () => {
      try {
        const saved = await actions.save(form);
        if ('navigate' in saved) {
          const { href, feedback } = splitActionFeedback(inAppHref(saved.navigate) ?? REPLACEMENT_CREDIT_HREF);
          showFeedback(feedback);
          setLeavingTo(href);
          return;
        }
        refuse(saved);
      } catch (error) {
        if (isActionRedirect(error)) throw error;
        // The answer was lost, not necessarily the credit: never invite a second one.
        refuse('uncertain');
      }
      inFlight.current = false;
    });
  };
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refusals > 0) noticeRef.current?.focus();
  }, [refusals]);

  const figures = refused !== null && refused !== 'uncertain' && 'figures' in refused ? refused.figures : NO_FIGURES;
  const notice = refused !== null && (
    <div
      ref={noticeRef}
      role="alert"
      tabIndex={-1}
      className="max-h-[40vh] overflow-y-auto rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-foreground"
      data-testid="leave-credit-refused"
    >
      {refused === 'uncertain' ? (
        <p>{t('page.uncertain')}</p>
      ) : (
        <p>
          <strong className="font-semibold text-destructive">{t('page.notAdded')}</strong> {'error' in refused ? errorText(refused.error) : t('page.figuresChanged')}
        </p>
      )}
      {figures.length > 0 && (
        <ul className="mt-1.5 list-disc pl-5 tabular-nums">
          {figures.map((figure) => (
            <li key={figure.workedDate}>{t('page.figure', { date: formatDmy(figure.workedDate), days: formatDays(figure.days) })}</li>
          ))}
        </ul>
      )}
    </div>
  );

  const employee = chosen ? { name: chosen.name, code: chosen.code, companyName: chosen.company } : null;
  const cancel = () => (unsaved ? setAskingToLeave(true) : setLeavingTo(REPLACEMENT_CREDIT_HREF));

  return (
    <div className="space-y-4" data-testid="leave-credit-grant-form">
      <SectionCard index={daysByHr ? undefined : 1} title={t('add.employee')}>
        <div className={cn('grid items-center', daysByHr ? 'gap-3 @2xl:grid-cols-2' : 'gap-x-6 gap-y-2 @2xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]')}>
          <div ref={pickerBox} data-testid="leave-credit-employee-picker">
            <Combobox
              value={picked}
              controlled
              options={employees.map((e) => ({ value: e.id, label: e.code ? `${e.code} — ${e.name}` : e.name }))}
              placeholder={t('add.employeePlaceholder')}
              searchPlaceholder={t('add.search')}
              noResultsLabel={t('add.noResults')}
              legacySuffix=""
              ariaLabel={t('add.employee')}
              aria-describedby="leave-credit-employee-state"
              // Added to the field's own look: a class given here replaces it, and the box around the picker with it.
              className={cn(inputCls, 'h-11 sm:h-9 sm:pointer-coarse:h-11')}
              disabled={saving}
              onValueChange={(id) => {
                if (id === picked) return;
                if (entered) setChangingTo(id);
                else pick(id);
              }}
            />
          </div>
          {daysByHr ? (
            <p className={cn(inputCls, 'h-auto min-h-11 items-center bg-muted text-muted-foreground sm:min-h-9 sm:pointer-coarse:min-h-11')} data-testid="leave-credit-company">
              {chosen && (
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="sr-only">{t.rich('page.company', { name: '', b: () => null })}</span>
                  {chosen.company}
                </span>
              )}
            </p>
          ) : (
            <p className="min-h-5 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="leave-credit-company">
              {chosen && t.rich('page.company', { name: chosen.company, b: bold })}
            </p>
          )}
        </div>
        {/* Its line is always there, so the dates below stay where they are while the employee is checked. */}
        <div id="leave-credit-employee-state" aria-live="polite" className="mt-2 min-h-5 max-w-3xl text-xs">
          {picked !== '' && (answer === undefined || answer.asking) && <p className="text-muted-foreground">{t('add.checkingEmployee')}</p>}
          {contextFailed && (
            <p className="text-destructive" data-testid="leave-credit-employee-failed">
              {t('page.employeeFailed')}{' '}
              <button type="button" {...retryFocus} onClick={() => askAgain([picked])} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2 sm:min-h-6">
                {tr('table.dayTypeRetry')}
              </button>
            </p>
          )}
          {refusal && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive" data-testid="leave-credit-grant-refusal">
              {refusal}
            </p>
          )}
          {agreementNeeded && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" data-testid="leave-credit-first-schedule">
              {t('add.firstScheduleConsent')}
            </p>
          )}
        </div>
      </SectionCard>

      {daysByHr ? (
        <DeclaredCreditTable
          key={subject || 'none'}
          employmentId={subject}
          employee={employee}
          today={today}
          consent={agreementNeeded}
          ordinaryDayAllowed={context?.ordinaryDayAllowed ?? false}
          dayAction={actions.day}
          datesAction={daysByHr.datesAction}
          recordsAction={actions.records}
          expiredNote={expiredNote}
          refusal={refusal}
          reason={reason}
          onReason={setReason}
          saving={saving}
          refusals={refusals}
          notice={notice}
          submitAction={save}
          onEntered={setEntered}
          onCancel={cancel}
        />
      ) : (
        <LeaveCreditRequestTable
          key={subject || 'none'}
          replacementType={replacementType}
          submitAction={save}
          today={today}
          requiresFirstScheduleConsent={agreementNeeded}
          dayFactsAction={actions.dayFacts}
          claimReviewAction={actions.claimReview}
          tiers={context?.tiers ?? null}
          ordinaryDayAllowed={context?.ordinaryDayAllowed ?? false}
          hr={{
            employmentId: subject,
            employee,
            dayAction: actions.day,
            recordsAction: actions.records,
            expiredNote,
            refusal,
            reason,
            onReason: setReason,
            saving,
            figures,
            refusals,
            notice,
            onEntered: setEntered,
            onCancel: cancel,
          }}
        />
      )}

      {changingTo !== null && (
        <ConfirmDialog
          title={t('page.changeTitle')}
          description={daysByHr ? t('declared.changeBody') : t('page.changeBody')}
          confirmLabel={t('page.change')}
          cancelLabel={t('page.stay')}
          variant="default"
          onConfirm={() => {
            pick(changingTo);
            setChangingTo(null);
          }}
          onCancel={() => setChangingTo(null)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            picker.current?.focus();
          }}
        />
      )}
      {askingToLeave && (
        <ConfirmDialog
          title={t('page.leaveTitle')}
          description={t('page.leaveBody')}
          confirmLabel={t('page.leave')}
          cancelLabel={t('page.stay')}
          onConfirm={() => {
            setAskingToLeave(false);
            setLeavingTo(REPLACEMENT_CREDIT_HREF);
          }}
          onCancel={() => setAskingToLeave(false)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            cancelButton()?.focus();
          }}
        />
      )}
    </div>
  );
}

const bold = (chunks: ReactNode) => <strong className="font-semibold text-foreground">{chunks}</strong>;
/** The dialog has no trigger of its own, so focus goes back to the button that asked. */
const cancelButton = () => document.querySelector<HTMLElement>('[data-testid="leave-credit-cancel"]');
