'use client';

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button, inputCls } from '@/components/ui';
import { ActionButton } from '@/components/ui/action-button';
import { DateField } from '@/components/ui/date-field';
import { isActionRedirect } from '@/lib/action-feedback-result';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { benefitStartDateIssue, previousPeriodEnd, type BenefitStartDateAlsoChange } from '@/lib/benefit-start-date';
import { formatDmy } from '@/lib/date-display';
import { personnelWorkflowInput } from '@/lib/personnel-form-contract';
import { movementPageHref } from '@/lib/personnel-movement-navigation';
import type { BenefitStartDateOutcome } from './actions';
import { MovementRefusalText } from './movement-refusal-text';

/** How long a save may go unanswered before the pop-up says it could not confirm it. */
export const BENEFIT_START_DATE_CONFIRM_WITHIN_MS = 20_000;

/** 7ee0135e r2 — a Job Grade on the Benefit Effective card: a grey field with a lock, never an entry. The grade changes
 *  through Profile > Movement only; the lock says so on hover, and when tapped or pressed. */
export function LockedJobGrade({ grade }: { grade: string }) {
  const t = useTranslations('people.detail');
  const [explained, setExplained] = useState(false);
  const helpId = useId();
  return (
    <div data-testid="benefit-effective-locked-grade">
      <span role="group" aria-disabled="true" aria-label={`${t('benefitEffective.colGrade')}: ${grade}`}
        className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-1 text-muted-foreground">
        <button
          type="button"
          title={t('benefitEffective.gradeLockedHelp')}
          aria-label={t('benefitEffective.gradeLockedLabel')}
          aria-expanded={explained}
          aria-controls={helpId}
          onClick={() => setExplained((shown) => !shown)}
          className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Lock aria-hidden="true" className="size-3.5" />
        </button>
        <span>{grade}</span>
      </span>
      <p className="mt-0.5 text-xs text-muted-foreground">{t('benefitEffective.gradeLockedNote')}</p>
      <p id={helpId} hidden={!explained} className="mt-1 max-w-xs text-xs text-foreground">{t('benefitEffective.gradeLockedHelp')}</p>
    </div>
  );
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <li data-ok={ok} className={ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>{children}</li>;
}

/**
 * 7ee0135e r2 — "Edit start date" on the current Benefit Effective row. It corrects the Effective Date of the Employment
 * History event that started this grade; the service re-reads that event and applies every rule again. The date rules
 * the card owns turn green here as they are met; Employment History's own rules answer on Save, with its message shown
 * in this pop-up and the entries kept. When the change reaches closed payroll, Employment History asks for a
 * confirmation and the tick box appears.
 *
 * The answer is awaited as a plain call, not through a transition, so an unanswered save can never hold up the rest of
 * the page. A save whose answer cannot be read, or has not come after BENEFIT_START_DATE_CONFIRM_WITHIN_MS, says so and
 * points at Employment History; it is never retried here. A late "saved" still draws the page again.
 */
export function EditBenefitStartDate({ save, employmentId, movementId, gradeName, previousGradeName, currentStart, previousStart, today,
  alsoChanges, confirmWithinMs = BENEFIT_START_DATE_CONFIRM_WITHIN_MS }: {
  save: (data: FormData) => Promise<BenefitStartDateOutcome>;
  employmentId: string;
  movementId: string;
  gradeName: string;
  previousGradeName: string;
  currentStart: string;
  previousStart: string;
  /** Today from the HR date owner, as the page read it. */
  today: string;
  /** What else the event changed, by kind and never by value: it moves with the date, and nothing on the Leave tab shows it. */
  alsoChanges: readonly BenefitStartDateAlsoChange[];
  confirmWithinMs?: number;
}) {
  const t = useTranslations('people.detail');
  const router = useRouter();
  /** The save the pop-up is showing: a late answer to an earlier one never writes into the entries on screen. */
  const attempt = useRef(0);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(currentStart);
  const [reason, setReason] = useState('');
  const [askConfirmation, setAskConfirmation] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);

  const issue = benefitStartDateIssue(date, { currentStart, previousStart, today });
  const valid = issue === null;
  const ready = valid && reason.trim().length > 0 && (!askConfirmation || confirmed) && !uncertain;

  const changeOpen = (next: boolean) => {
    if (pending) return;
    setOpen(next);
    if (!next) return;
    attempt.current += 1;
    setDate(currentStart);
    setReason('');
    setAskConfirmation(false);
    setConfirmed(false);
    setRefusal(null);
    setUncertain(false);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !ready) return;
    const data = new FormData(event.currentTarget);
    // Which record the card showed; the service only checks them against what it reads itself.
    data.set('employmentId', employmentId);
    data.set('movementId', movementId);
    const id = ++attempt.current;
    const shown = () => attempt.current === id;
    setPending(true);
    setRefusal(null);
    const timer = setTimeout(() => {
      if (!shown()) return;
      setPending(false);
      setUncertain(true);
    }, confirmWithinMs);
    void save(data).then(
      (outcome): BenefitStartDateOutcome | 'uncertain' | null => outcome,
      (error: unknown) => (isActionRedirect(error) ? null : 'uncertain' as const),
    ).then((outcome) => {
      clearTimeout(timer);
      if (shown()) {
        setPending(false);
        setUncertain(outcome === 'uncertain');
      }
      if (outcome === null || outcome === 'uncertain') return;
      if (outcome.status === 'saved') {
        if (shown()) setOpen(false);
        toast.success(outcome.message);
        redrawPageKeepingFrame(router);
      } else if (shown()) {
        setRefusal(outcome.message);
        if (outcome.needsClosedPayrollConfirmation) setAskConfirmation(true);
      }
    });
  };

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <Button type="button" size="sm" variant="outline" className="border-primary text-primary hover:text-primary" data-testid="benefit-effective-edit-start">{t('benefitEffective.editStart')}</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          data-testid="benefit-effective-edit-start-dialog"
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
        >
          <Dialog.Title className="text-base font-semibold">{t('benefitEffective.editTitle', { grade: gradeName })}</Dialog.Title>
          <form onSubmit={submit} aria-busy={pending} className="mt-4 space-y-4 text-sm">
            <label className="block">
              <span className="mb-1 block font-medium">{t('benefitEffective.newStart')}</span>
              <DateField {...personnelWorkflowInput('employment_history.event_information.effectivefrom', 'movement', 'record')}
                label={t('benefitEffective.newStart')} className={inputCls} value={date} disabled={pending}
                onChange={(event) => setDate(event.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium">{t('benefitEffective.reason')} <span aria-hidden="true" className="text-destructive">*</span></span>
              <input {...personnelWorkflowInput('employment_history.event_information.correctionreason', 'movement', 'record')}
                className={inputCls} value={reason} maxLength={200} disabled={pending} placeholder={t('benefitEffective.reasonHint')}
                onChange={(event) => setReason(event.target.value)} />
            </label>
            <p role="note" data-testid="benefit-effective-preview"
              className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-blue-950 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100">
              {valid
                ? t('benefitEffective.preview', { grade: gradeName, start: formatDmy(date), previous: previousGradeName, end: formatDmy(previousPeriodEnd(date)) })
                : t('benefitEffective.previewWaiting')}
            </p>
            {alsoChanges.length > 0 && (
              <p role="note" data-testid="benefit-effective-also-changed"
                className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                {t(`benefitEffective.alsoChanged.${alsoChanges.length > 1 ? 'both' : alsoChanges[0]}`)}
              </p>
            )}
            <div>
              <p className="font-medium">{t('benefitEffective.checkedHere')}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5" data-testid="benefit-effective-checks">
                <Check ok={!!date && issue !== 'invalidDate' && date > previousStart}>{t('benefitEffective.checkAfterPrevious', { date: formatDmy(previousStart) })}</Check>
                <Check ok={!!date && issue !== 'invalidDate' && date <= today}>{t('benefitEffective.checkNotFuture')}</Check>
                <Check ok={!!date && issue !== 'invalidDate' && date !== currentStart}>{t('benefitEffective.checkDifferent')}</Check>
              </ul>
            </div>
            <div>
              <p className="font-medium">{t('benefitEffective.checkedOnSave')}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                <li>{t('benefitEffective.saveCheckGroupJoin')}</li>
                <li>{t('benefitEffective.saveCheckSameDate')}</li>
                <li>{t('benefitEffective.saveCheckClosedPayroll')}</li>
              </ul>
            </div>
            {refusal && (
              <p role="alert" data-testid="benefit-effective-refusal" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 font-medium text-destructive">
                <MovementRefusalText message={refusal} employmentId={employmentId} />
              </p>
            )}
            {askConfirmation && (
              <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                <input type="checkbox" name="acknowledgeClosedPayroll" value="1" className="mt-0.5" checked={confirmed}
                  disabled={pending} onChange={(event) => setConfirmed(event.target.checked)} />
                <span>{t('benefitEffective.closedPayrollConfirm')}</span>
              </label>
            )}
            {uncertain && (
              <p role="alert" data-testid="benefit-effective-uncertain" className="rounded-md border border-amber-500/50 bg-amber-50 px-3 py-2 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
                {t('benefitEffective.uncertain')}{' '}
                <Link href={movementPageHref(employmentId, 'history')} className="font-medium underline underline-offset-2">{t('benefitEffective.openHistory')}</Link>
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="outline" size="sm" disabled={pending}>{t('benefitEffective.cancel')}</Button>
              </Dialog.Close>
              <ActionButton type="submit" actionKind="saving" aria-busy={pending} disabled={!ready}
                className="inline-flex h-8 items-center justify-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                {t('benefitEffective.save')}
              </ActionButton>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
