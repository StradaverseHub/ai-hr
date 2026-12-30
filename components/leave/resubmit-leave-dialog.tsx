'use client';

/**
 * c507f512 Stage 2 — Edit & Resubmit: the application form, opened from a rejected or cancelled application with that
 * application's own values, and sent as a NEW application. The earlier one is only read.
 *
 * THE FORM HOLDS STILL. Pressing the button first asks for everything the form shows (the values, the choices, the first
 * count and balance, and what can no longer be used), and opens it complete. The pop-up has a fixed height with its
 * message and buttons at the foot, each field keeps its place whatever is chosen, and what a leave type has not is
 * greyed out rather than taken away.
 *
 * Nothing is agreed to in advance: unpaid days are confirmed again on this form.
 * The service decides everything (core/leave-resubmission.ts, which calls requestLeave); a refusal shows above the
 * buttons and nothing is sent.
 */
import { type ComponentProps, type ReactNode, useRef, useState, useTransition } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useActionFeedbackLabels, usePendingAction } from '../action-feedback';
import { LeaveDurationFields, type LeaveFormOpening, type LeaveTypeOption } from '../leave-duration-fields';
import { useActionFeedbackToast } from '../ui/toast-trigger';
import { Button, Field, inputCls } from '../ui';
import { LeaveReasonField, type LeaveReasonChoice } from './leave-reason-field';
import { SubmitWords, sizeOf, submissionLabels, submitWordsCls } from './submitted-as';
import { type ActionNavigation, inAppHref, redrawPageKeepingFrame, splitActionFeedback } from '@/lib/action-navigation';

/** What the form opens with (app/leave/resubmit-actions.ts), worded for the reader already. */
export type LeaveResubmissionOpening = {
  originalId: string;
  /** The earlier application's Application ID. */
  reference: string;
  employmentId: string;
  types: LeaveTypeOption[];
  /** The approved credits listed while Replacement Leave is chosen (c507f512 revision 5). */
  replacementCredits: ComponentProps<typeof LeaveDurationFields>['replacementCredits'];
  values: LeaveFormOpening;
  /** The line under each date: what it was. */
  was: { start: string; end: string };
  reasons: LeaveReasonChoice[];
  /** The reason to open on: one in the list, or the earlier wording where reasons are typed. */
  reason: string | null;
  remark: string;
  /** The earlier attachment, when it can still be kept. */
  document: { fileName: string } | null;
  /** Why something could not be carried over. They stay for as long as the form is open. */
  notes: {
    type: string | null; splitTypes: string | null; duration: string | null; dates: string | null; reason: string | null; document: string | null;
  };
};

/** How the earlier application ended, as the panel already says it. */
export type LeaveResubmissionEnded =
  | { status: 'rejected'; on: string | null; reason: string | null }
  | { status: 'cancelled'; line: string | null };

type FieldsProps = ComponentProps<typeof LeaveDurationFields>;

export function ResubmitLeaveDialog({ originalId, reference, ended, returnContext, formAction, submitAction, previewAction, summaryAction }: {
  originalId: string;
  reference: string;
  ended: LeaveResubmissionEnded;
  /** The list's own view, so saving returns to it. */
  returnContext: string;
  formAction: (originalId: string) => Promise<{ opening: LeaveResubmissionOpening } | { error: string }>;
  submitAction: (formData: FormData) => Promise<{ error: string; listIsOld?: true } | ActionNavigation>;
  previewAction: NonNullable<FieldsProps['action']>;
  summaryAction: FieldsProps['summaryAction'];
}) {
  const t = useTranslations('leave');
  const router = useRouter();
  const showFeedback = useActionFeedbackToast();
  const [opening, setOpening] = useState<LeaveResubmissionOpening | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, startLoading] = useTransition();
  const [pending, startSubmit] = useTransition();
  const [refusal, setRefusal] = useState({ text: '', attempt: 0 });
  const [zeroDays, setZeroDays] = useState(false);
  // 559b2b0e — the leave type it will be submitted as, when that is not the one chosen: the button says it.
  const [submitAs, setSubmitAs] = useState<string | null>(null);
  const submitNames = submissionLabels(opening?.types ?? []);
  // While it is sent the button says so in the size it had, so Cancel beside it does not move.
  const [sendSize, setSendSize] = useState<ReturnType<typeof sizeOf>>();
  const button = useRef<HTMLButtonElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  // A second press before the first is answered does nothing; the database is what makes a second one impossible.
  const sending = useRef(false);
  const listIsOld = useRef(false);
  usePendingAction(loading, useActionFeedbackLabels().loading, false);

  const openForm = () => {
    if (loading || open) return;
    startLoading(async () => {
      let answer: Awaited<ReturnType<typeof formAction>>;
      try {
        answer = await formAction(originalId);
      } catch {
        answer = { error: t('resubmit.openFailed') };
      }
      if ('error' in answer) {
        // The panel shows an older state of this application: say why and draw it again.
        showFeedback(new URLSearchParams({ error: answer.error }));
        redrawPageKeepingFrame(router);
        return;
      }
      listIsOld.current = false;
      setRefusal({ text: '', attempt: 0 });
      setZeroDays(answer.opening.values.preview?.days === 0);
      setOpening(answer.opening);
      setOpen(true);
    });
  };
  const close = () => {
    setOpen(false);
    if (listIsOld.current) redrawPageKeepingFrame(router);
  };
  const refuse = (text: string) => {
    setRefusal((last) => ({ text, attempt: last.attempt + 1 }));
    requestAnimationFrame(() => message.current?.focus());
  };
  const send = (data: FormData) => {
    if (sending.current || zeroDays) return;
    sending.current = true;
    setSendSize(sizeOf(sendButton.current));
    startSubmit(async () => {
      try {
        const answer = await submitAction(data);
        if ('error' in answer) {
          if (answer.listIsOld) listIsOld.current = true;
          refuse(answer.error);
          return;
        }
        setOpen(false);
        const target = inAppHref(answer.navigate);
        if (!target) return;
        const { href, feedback } = splitActionFeedback(target);
        showFeedback(feedback);
        router.replace(href, { scroll: false });
      } catch {
        // It may have been saved before the answer was lost; the list is read again when the form closes.
        listIsOld.current = true;
        refuse(t('submitUnconfirmed'));
      } finally {
        sending.current = false;
      }
    });
  };

  const bold = { b: (chunks: ReactNode) => <strong className="font-semibold">{chunks}</strong> };
  const from = ended.status === 'rejected'
    ? ended.on && ended.reason ? t.rich('resubmit.fromRejectedReason', { ...bold, reference, date: ended.on, reason: ended.reason })
      : ended.on ? t.rich('resubmit.fromRejected', { ...bold, reference, date: ended.on })
      : t.rich('resubmit.fromEnded', { ...bold, reference, ended: t('status.rejected') })
    : t.rich('resubmit.fromEnded', { ...bold, reference, ended: ended.line ?? t('status.cancelled') });

  return (
    <>
      <Button
        ref={button}
        type="button"
        size="sm"
        // Not `disabled` or `aria-busy` while it reads: the shared button would drop the focus and grow by its spinner.
        // The reader hears it from usePendingAction above.
        aria-disabled={loading}
        aria-haspopup="dialog"
        className={loading ? 'cursor-progress opacity-70' : undefined}
        onClick={openForm}
        data-testid="resubmit-leave"
      >
        {t('resubmit.button')}
      </Button>
      <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !pending) close(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Content
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => { event.preventDefault(); button.current?.focus(); }}
            className="fixed left-1/2 top-[5dvh] z-50 flex h-[min(90dvh,52rem)] w-[calc(100%-2rem)] max-w-[47.5rem] -translate-x-1/2 flex-col rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
            data-testid="resubmit-form"
          >
            <Dialog.Title className="shrink-0 px-5 pb-3 pt-5 text-base font-semibold">{t('resubmit.title')}</Dialog.Title>
            {opening && (
              <form
                className="flex min-h-0 flex-1 flex-col"
                onSubmit={(event) => { event.preventDefault(); send(new FormData(event.currentTarget)); }}
              >
                <fieldset disabled={pending} className="contents">
                  <input type="hidden" name="originalId" value={opening.originalId} />
                  <input type="hidden" name="leaveOrigin" value="history" />
                  <input type="hidden" name="leaveContext" value={returnContext} />
                  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4 [scrollbar-gutter:stable]" data-testid="resubmit-body">
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-foreground dark:border-amber-700 dark:bg-amber-950/40" data-testid="resubmit-from">
                      <p className="break-words">{from}</p>
                      <p className="mt-0.5 text-xs">{t('resubmit.sendsNew')}</p>
                    </div>
                    <LeaveDurationFields
                      types={opening.types}
                      ownEmploymentId={opening.employmentId}
                      opening={opening.values}
                      action={previewAction}
                      summaryAction={summaryAction}
                      onZeroDaysChange={setZeroDays}
                      replacementCredits={opening.replacementCredits}
                      // A new application takes its reason from today's list, so nothing is kept (df384f3d).
                      onSubmittedAsChange={setSubmitAs}
                      reasonField={(_leaveType, rule, keepPlace) => (
                        <LeaveReasonField
                          reasons={opening.reasons}
                          rule={rule}
                          keepPlace={keepPlace}
                          current={{ reason: opening.reason }}
                          keep={false}
                          note={<Note text={opening.notes.reason} />}
                        />
                      )}
                      arrange={(part) => (
                        <>
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>{part.leaveType}<Note text={opening.notes.type} /><Hint text={opening.notes.splitTypes} /></div>
                            <div>{part.duration}<Note text={opening.notes.duration} /></div>
                            <div>{part.startDate}<Hint text={opening.was.start} /></div>
                            <div>{part.endDate}<Hint text={opening.was.end} /></div>
                          </div>
                          <Note text={opening.notes.dates} />
                          {part.halfDays}
                          {part.submittedAs}
                          {part.figures}
                          {part.reason}
                          <div>
                            <DocumentField earlier={opening.document} reference={opening.reference} />
                            <Note text={opening.notes.document} />
                          </div>
                          <Field label={t('employeeRemarkOptionalLabel')}>
                            <textarea name="employeeRemark" rows={2} defaultValue={opening.remark} className={`${inputCls} h-auto`} />
                          </Field>
                          <div className="space-y-4 empty:hidden">{part.typeDetails}</div>
                          {part.notices}
                        </>
                      )}
                    />
                  </div>
                  {/* The same gutter as the part above, so the message and the buttons end where the fields do. */}
                  <div className="shrink-0 space-y-3 overflow-hidden border-t border-border px-5 py-3 [scrollbar-gutter:stable]" data-testid="resubmit-foot">
                    {/* Two wordings in one place, so neither the buttons nor the fields move when the count is zero. */}
                    <p className="grid text-xs text-muted-foreground">
                      <span aria-hidden={zeroDays} className={zeroDays ? 'invisible [grid-area:1/1]' : '[grid-area:1/1]'}>{t('resubmit.rulesAgain')}</span>
                      <span role="status" className={zeroDays ? 'text-foreground [grid-area:1/1]' : 'invisible [grid-area:1/1]'}>{zeroDays ? t('zeroDaysHint') : null}</span>
                    </p>
                    {refusal.text && (
                      <p key={refusal.attempt} ref={message} role="alert" tabIndex={-1} className="max-h-32 overflow-y-auto rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive" data-testid="resubmit-refusal">
                        {refusal.text}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-3">
                      <Button type="button" variant="outline" onClick={close}>{t('resubmit.cancel')}</Button>
                      <Button
                        ref={sendButton}
                        type="submit"
                        disabled={pending || zeroDays}
                        aria-busy={pending}
                        pendingLabel={t('submittingRequest')}
                        className={submitNames.length || submitAs ? submitWordsCls : undefined}
                        style={pending ? sendSize : undefined}
                      >
                        <SubmitWords words={t('resubmit.submit')} sending={t('submittingRequest')} submitAs={submitAs} possible={submitNames} />
                      </Button>
                    </div>
                  </div>
                </fieldset>
              </form>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

/** Why something could not be carried over, under the field it is about. */
function Note({ text }: { text: string | null }) {
  return text ? <p className="mt-1.5 break-words text-xs text-amber-800 dark:text-amber-300" data-resubmit-note>{text}</p> : null;
}
function Hint({ text }: { text: string | null }) {
  return text ? <p className="mt-1.5 text-xs text-muted-foreground">{text}</p> : null;
}

/**
 * The supporting document: the earlier application's, another one, or none. `attachment` says which; the earlier file is
 * never named by the browser, because the service reads it from the earlier application itself.
 */
function DocumentField({ earlier, reference }: { earlier: { fileName: string } | null; reference: string }) {
  const t = useTranslations('leave');
  const [choice, setChoice] = useState<{ kind: 'keep' } | { kind: 'none' } | { kind: 'new'; fileName: string }>(earlier ? { kind: 'keep' } : { kind: 'none' });
  const input = useRef<HTMLInputElement>(null);
  const drop = () => { if (input.current) input.current.value = ''; };
  const back = choice.kind === 'none' && earlier != null;
  const linkCls = 'whitespace-nowrap rounded text-sm font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div role="group" aria-label={t('documentLabel')} data-testid="resubmit-document">
      <span className="text-xs font-medium text-muted-foreground">{t('documentLabel')}</span>
      <input type="hidden" name="attachment" value={choice.kind} />
      <input
        ref={input}
        type="file"
        name="document"
        accept="image/jpeg,image/png,application/pdf"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          // Closing the file window without a file leaves the choice as it was.
          if (file) setChoice({ kind: 'new', fileName: file.name });
          else if (choice.kind === 'new') setChoice({ kind: 'none' });
        }}
      />
      <div className="mt-1.5 flex min-h-9 items-center justify-between gap-3 rounded-md border border-input px-3 py-1.5 text-sm">
        <span className="min-w-0 truncate" aria-live="polite">
          {choice.kind === 'keep' && earlier ? <>{earlier.fileName} <span className="text-muted-foreground">{t('resubmit.documentFrom', { reference })}</span></>
            : choice.kind === 'new' ? choice.fileName
            : <span className="text-muted-foreground">{t('resubmit.documentNone')}</span>}
        </span>
        <span className="flex shrink-0 gap-3">
          <button
            type="button"
            className={`${linkCls} ${choice.kind === 'none' && !back ? 'invisible' : ''}`}
            onClick={() => { drop(); setChoice(back ? { kind: 'keep' } : { kind: 'none' }); }}
          >
            {back ? t('resubmit.documentPutBack') : t('resubmit.documentRemove')}
          </button>
          <button type="button" className={linkCls} onClick={() => input.current?.click()}>
            {choice.kind === 'none' ? t('resubmit.documentChoose') : t('resubmit.documentReplace')}
          </button>
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t('documentHint')}</p>
    </div>
  );
}
