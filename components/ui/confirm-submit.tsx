'use client';

import * as React from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Button, buttonVariants, type ButtonProps } from './button';
import { DateField } from './date-field';
import { cn } from '@/lib/utils';

/** An optional free-text field rendered inside the confirm dialog (e.g. a "reason" for a reset). The
 *  value is mirrored into a hidden input that lives INSIDE the enclosing <form> (the dialog body itself
 *  renders in a Portal outside the form, so it can't post directly), so it reaches the server action. */
export type ReasonField = {
  name: string;
  label: string;
  placeholder?: string;
  /** When true, Confirm stays disabled until the field is non-empty. */
  required?: boolean;
};

/** Feedback f1701466 — opt-in two-step confirmation. Step 1 shows title/subtitle/description with
 *  No / Yes; Yes ADVANCES to step 2 (it must never close the dialog), which shows `warning`, a mandatory
 *  checkbox list under `reasonLegend`, and the final Confirm (disabled until ≥1 box is ticked). Each
 *  checked value is mirrored as a hidden input `name` INSIDE the enclosing <form> (same Portal caveat as
 *  `reasonField`), so the server action reads them via formData.getAll(name). */
export type TwoStep = {
  warning: string;
  reasonLegend: string;
  reasonOptions: { value: string; label: string }[];
  name: string;
  yesLabel: string;
  noLabel: string;
};

/** 646355e5 — an optional required confirmation checkbox. Confirm stays disabled until it is ticked, and
 *  the ticked value posts as `name=1` through a hidden input kept in the form (same Portal caveat). */
export type AcknowledgementField = { name: string; label: string; warning?: string };

/** ef42c78b — a required date asked inside the dialog (stop this record FROM when). It opens on `defaultValue`, and posts
 *  under `name` through a hidden input kept in the form (same Portal caveat); Confirm stays disabled while it is empty. */
export type DateAnswerField = { name: string; label: string; defaultValue: string };

type Props = {
  children: React.ReactNode;
  title?: string;
  /** Optional line between title and description (e.g. "Leave Year 2027" — WHICH record is targeted). */
  subtitle?: string;
  description?: string;
  confirmLabel?: string;
  reasonField?: ReasonField;
  acknowledgement?: AcknowledgementField;
  dateField?: DateAnswerField;
  twoStep?: TwoStep;
  /** f00bd1eb — the dismiss button's words when "Cancel" would be wrong (a refusal is closed, not cancelled). */
  cancelLabel?: string;
  /** f00bd1eb — the confirm button's variant when it differs from the trigger's (a destructive-looking
   *  trigger whose dialog offers a safe alternative, e.g. Delete → "Archive instead"). Defaults to `variant`. */
  confirmVariant?: ButtonProps['variant'];
  /** 82a98bda — keep the trigger disabled while the enclosing form's action is in flight. The dialog closes as
   *  soon as Confirm is pressed, so without this the trigger is clickable again before the first submit has
   *  finished and a second confirm posts the same action twice. Opt-in, so every other caller is unchanged. */
  disableWhilePending?: boolean;
  /** One more value the confirmed submit posts, for a form whose other button saves without it. */
  post?: { name: string; value: string };
} & Omit<ButtonProps, 'type'>;

/**
 * A destructive-action button that opens a confirmation dialog and, on confirm, submits its
 * enclosing <form> (server action). Drop in place of a submit button inside the form.
 *
 * Pass `reasonField` to collect a short free-text reason inside the dialog — the value posts under
 * `reasonField.name` via a hidden input kept in the form (the dialog content is portalled out of it).
 *
 * Pass `twoStep` for the Yes/No → reason-checkboxes → Confirm flow (f1701466). Backward-compatible:
 * without it the dialog behaves exactly as before.
 */
export function ConfirmSubmit({
  children,
  title,
  subtitle,
  description,
  confirmLabel,
  reasonField,
  acknowledgement,
  dateField,
  twoStep,
  cancelLabel,
  confirmVariant,
  disableWhilePending,
  post,
  variant = 'destructive',
  disabled,
  ...props
}: Props) {
  const t = useTranslations('components.confirmSubmit');
  const { pending } = useFormStatus();
  const triggerDisabled = disabled || (!!disableWhilePending && pending);
  const resolvedTitle = title ?? t('title');
  const resolvedConfirmLabel = confirmLabel ?? t('confirm');
  const ref = React.useRef<HTMLButtonElement>(null);
  const postRef = React.useRef<HTMLButtonElement>(null);
  const [reason, setReason] = React.useState('');
  const [step, setStep] = React.useState<1 | 2>(1);
  const [checked, setChecked] = React.useState<string[]>([]);
  const [acknowledged, setAcknowledged] = React.useState(false);
  const [date, setDate] = React.useState(dateField?.defaultValue ?? '');
  const onStep2 = !!twoStep && step === 2;
  const confirmDisabled =
    (!!reasonField?.required && reason.trim().length === 0) || (!!twoStep && checked.length === 0) ||
    (!!acknowledgement && !acknowledged) || (!!dateField && date === '');
  return (
    <AlertDialog.Root
      onOpenChange={(open) => {
        if (!open) {
          setReason('');
          setStep(1);
          setChecked([]);
          setAcknowledged(false);
          setDate(dateField?.defaultValue ?? '');
        }
      }}
    >
      {/* Hidden mirrors live inside the enclosing <form> (unlike the portalled dialog body) so the
          reason text / checked reason codes are included in the submitted FormData. */}
      {post ? <button ref={postRef} type="submit" name={post.name} value={post.value} hidden tabIndex={-1} aria-hidden /> : null}
      {reasonField ? <input type="hidden" name={reasonField.name} value={reason} /> : null}
      {acknowledgement && acknowledged ? <input type="hidden" name={acknowledgement.name} value="1" /> : null}
      {dateField ? <input type="hidden" name={dateField.name} value={date} /> : null}
      {twoStep
        ? checked.map((v) => <input key={v} type="hidden" name={twoStep.name} value={v} />)
        : null}
      <AlertDialog.Trigger asChild>
        <Button ref={ref} type="button" variant={variant} disabled={triggerDisabled} aria-busy={disableWhilePending && pending ? true : undefined} {...props}>
          {children}
        </Button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] overflow-y-auto w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg">
          <AlertDialog.Title className="text-base font-semibold">{resolvedTitle}</AlertDialog.Title>
          {subtitle ? <p className="mt-1 text-sm font-medium text-foreground">{subtitle}</p> : null}
          {description && !onStep2 ? (
            <AlertDialog.Description className="mt-1.5 text-sm text-muted-foreground">
              {description}
            </AlertDialog.Description>
          ) : null}
          {onStep2 ? (
            <>
              <p className="mt-1.5 text-sm text-muted-foreground">{twoStep.warning}</p>
              <fieldset className="mt-4">
                <legend className="mb-1 block text-xs font-medium text-foreground">
                  {twoStep.reasonLegend}
                </legend>
                {twoStep.reasonOptions.map((opt) => (
                  <label key={opt.value} className="flex items-center gap-2 py-1 text-sm text-foreground">
                    <input
                      type="checkbox"
                      className="size-4 rounded"
                      checked={checked.includes(opt.value)}
                      onChange={(e) =>
                        setChecked((prev) =>
                          e.target.checked ? [...prev, opt.value] : prev.filter((v) => v !== opt.value),
                        )
                      }
                    />
                    {opt.label}
                  </label>
                ))}
              </fieldset>
            </>
          ) : null}
          {reasonField ? (
            <label className="mt-4 block">
              <span className="mb-1 block text-xs font-medium text-foreground">{reasonField.label}</span>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={reasonField.placeholder}
                rows={3}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring dark:bg-input/30"
              />
            </label>
          ) : null}
          {dateField ? (
            <div className="mt-4">
              <span className="mb-1 block text-xs font-medium text-foreground">{dateField.label}</span>
              <DateField
                label={dateField.label}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground dark:bg-input/30"
              />
            </div>
          ) : null}
          {acknowledgement ? (
            <div className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              {acknowledgement.warning ? <p className="mb-2">{acknowledgement.warning}</p> : null}
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-1"
                />
                <span>{acknowledgement.label}</span>
              </label>
            </div>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="outline" size="sm">
                {twoStep && !onStep2 ? twoStep.noLabel : (cancelLabel ?? t('cancel'))}
              </Button>
            </AlertDialog.Cancel>
            {twoStep && !onStep2 ? (
              /* Step-1 "Yes" ADVANCES the dialog — deliberately a plain Button, NOT AlertDialog.Action
                 or Cancel (both close the dialog on click; known Radix footgun). */
              <Button type="button" variant={variant} size="sm" onClick={() => setStep(2)}>
                {twoStep.yesLabel}
              </Button>
            ) : (
              <AlertDialog.Action asChild>
                <Button
                  type="button"
                  variant={confirmVariant ?? variant}
                  size="sm"
                  disabled={confirmDisabled}
                  onClick={() => ref.current?.closest('form')?.requestSubmit(postRef.current)}
                >
                  {resolvedConfirmLabel}
                </Button>
              </AlertDialog.Action>
            )}
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/**
 * a32e894e revision 4 — a CONTROLLED message with one button: a refusal and its reason ("Medical Leave can't be deleted").
 * There is nothing to choose, so it is closed, never confirmed. Render it conditionally, like `ConfirmDialog` below.
 */
export function NoticeDialog({
  title,
  description,
  closeLabel,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  description: string;
  closeLabel: string;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Content
          onCloseAutoFocus={onCloseAutoFocus}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] overflow-y-auto w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
        >
          <AlertDialog.Title className="text-base font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 text-sm text-muted-foreground">{description}</AlertDialog.Description>
          <div className="mt-5 flex justify-end">
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="outline" size="sm">{closeLabel}</Button>
            </AlertDialog.Cancel>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/**
 * A CONTROLLED confirmation dialog for imperative flows (no enclosing <form>) — e.g. the Profile Options
 * grid's row delete, which calls a value-returning server action directly rather than submitting a form.
 * Render it conditionally; `onConfirm` runs the action, `onCancel` closes it.
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel,
  variant = 'destructive',
  onConfirm,
  onCancel,
  alternative,
  onCloseAutoFocus,
  children,
  bodyIsWords = false,
  busy,
}: {
  title?: string;
  description?: string;
  confirmLabel?: string;
  /** r304 — the dismiss button's words when "Cancel" would be ambiguous (the drawer's "Keep editing"). */
  cancelLabel?: string;
  variant?: ButtonProps['variant'];
  onConfirm: () => void;
  onCancel: () => void;
  /** 10581fd1 — a third answer, between the dismiss button and the one that confirms ("Leave without saving" beside "Save"). With it the
   *  buttons may take a second line on a phone. */
  alternative?: { label: string; onChoose: () => void };
  /** r304 — where focus goes when the dialog closes. It has no trigger, so Radix's own return lands on
   *  <body>; a caller inside another dialog passes this to put focus back where the user was. */
  onCloseAutoFocus?: (event: Event) => void;
  /** b3a88b4c — what one sentence cannot hold (a short list of numbers), between the description and the buttons. */
  children?: React.ReactNode;
  /** 10581fd1 — `children` are words only: they are read out with the description when the question opens. */
  bodyIsWords?: boolean;
  /** 10581fd1 — for an answer that takes a moment. Given (also as false), confirming does not close the question: its owner takes it away.
   *  True: it is being carried out. The button is greyed and keeps the focus, and Cancel and Escape still answer. */
  busy?: boolean;
}) {
  const t = useTranslations('components.confirmSubmit');
  const wordsId = React.useId();
  const body = (
    <>
      {description ? (
        <AlertDialog.Description className="mt-1.5 text-sm text-muted-foreground">{description}</AlertDialog.Description>
      ) : null}
      {children}
    </>
  );
  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Content
          onCloseAutoFocus={onCloseAutoFocus}
          {...(bodyIsWords ? { 'aria-describedby': wordsId } : {})}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] overflow-y-auto w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
        >
          <AlertDialog.Title className="text-base font-semibold">{title ?? t('title')}</AlertDialog.Title>
          {bodyIsWords ? <div id={wordsId}>{body}</div> : body}
          <div className={cn('mt-5 flex justify-end gap-2', alternative && 'flex-wrap')}>
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="outline" size="sm">
                {cancelLabel ?? t('cancel')}
              </Button>
            </AlertDialog.Cancel>
            {alternative ? (
              <AlertDialog.Action asChild>
                <Button type="button" variant="outline" size="sm" onClick={alternative.onChoose}>
                  {alternative.label}
                </Button>
              </AlertDialog.Action>
            ) : null}
            <AlertDialog.Action asChild>
              {busy === undefined ? (
                <Button type="button" variant={variant} size="sm" onClick={onConfirm}>
                  {confirmLabel ?? t('confirm')}
                </Button>
              ) : (
                // Not <Button>: a busy one is disabled, which loses the focus, and grows by its turning mark.
                <button
                  type="button"
                  aria-busy={busy}
                  aria-disabled={busy}
                  className={cn(buttonVariants({ variant, size: 'sm' }), busy && 'pointer-events-none opacity-50')}
                  onClick={(event) => {
                    event.preventDefault();
                    if (!busy) onConfirm();
                  }}
                >
                  {confirmLabel ?? t('confirm')}
                </button>
              )}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
