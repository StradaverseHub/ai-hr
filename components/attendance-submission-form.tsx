'use client';

import { createContext, useContext, useRef, useState, useTransition, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { isActionRedirect } from '@/lib/action-feedback-result';
import { ACTION_NAVIGATION_FIELD, type ActionNavigation } from '@/lib/action-navigation';
import { useTranslations } from 'next-intl';
import { Button } from './ui/button';
import { SteadySubmit } from './ui/steady-submit';
import { usePendingAction } from './action-feedback';
import { DatabaseErrorText } from './database-error-text';
import type { OvertimeApplicationRefusal } from '@/lib/overtime-application';
const SubmissionPending = createContext(false);
/** The value of the button that was pressed, on a form with more than one. */
const SubmissionPressed = createContext<string | null>(null);
const SubmissionError = createContext('');

/** `dates`: what an overtime application for several dates was refused with (9f7e15ef), for the form's own table. */
export type AttendanceSubmissionRefusal = { error: string; dates?: OvertimeApplicationRefusal };
export type AttendanceSubmissionResult = void | AttendanceSubmissionRefusal | ActionNavigation;
export type AttendanceSubmissionAction = (data: FormData) => AttendanceSubmissionResult | Promise<AttendanceSubmissionResult>;

/** Retain the live form (including its selected attachment) when routing cannot be resolved. */
export function AttendanceSubmissionForm({ action, className, children, onSubmitted, onNavigate, onRefused, errorPlaced = false }: {
  action: AttendanceSubmissionAction;
  className?: string;
  children: ReactNode;
  onSubmitted?: () => void;
  /** 9f7e15ef — given: the submission is marked (lib/action-navigation.ts), so the action answers with where to go, or
   *  with its refusal, instead of redirecting. The app frame is not drawn again and a refused form keeps every entry. */
  onNavigate?: (navigation: ActionNavigation) => void;
  /** 9f7e15ef — told of every refusal, with what it carries. */
  onRefused?: (refusal: AttendanceSubmissionRefusal) => void;
  /** 9f7e15ef — the form shows <AttendanceSubmissionError> in a place it keeps free, so a refusal moves no field. */
  errorPlaced?: boolean;
}) {
  const t = useTranslations('attendanceWorkflow');
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const [pressed, setPressed] = useState<string | null>(null);
  usePendingAction(pending,t('submissionSending'),true);
  const inFlight = useRef(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current || pending) return;
    inFlight.current = true;
    const data = new FormData(event.currentTarget);
    // 1d8bcf8e — a form with two decisions posts the one that was pressed, as the browser's own submission does.
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name) data.set(submitter.name, submitter.value);
    setPressed(submitter instanceof HTMLButtonElement ? submitter.value : null);
    if (onNavigate) data.set(ACTION_NAVIGATION_FIELD, 'client');
    start(async () => {
      setError('');
      try {
        const result = await action(data);
        if (result && 'error' in result) {
          setError(result.error);
          onRefused?.(result);
        } else {
          if (result && 'navigate' in result) onNavigate?.(result);
          onSubmitted?.();
        }
      } catch (failure) {
        if (isActionRedirect(failure)) {
          if (!('handled' in failure && failure.handled === true)) throw failure;
          onSubmitted?.();
          return;
        }
        setError(t('requestFailed'));
      } finally {
        inFlight.current = false;
      }
    });
  };
  // Keep the original server action for progressive enhancement. The hydrated handler preserves the live draft.
  return <SubmissionPending.Provider value={pending}><SubmissionPressed.Provider value={pressed}><SubmissionError.Provider value={error}><form action={action as (data: FormData) => void | Promise<void>} className={className} onSubmit={submit} aria-busy={pending}>
    {error && !errorPlaced && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"><DatabaseErrorText message={error} /></p>}
    <fieldset disabled={pending} className="m-0 min-w-0 space-y-2.5 border-0 p-0">{children}</fieldset>
  </form></SubmissionError.Provider></SubmissionPressed.Provider></SubmissionPending.Provider>;
}

/** The refusal, where the form keeps room for it; `children` is what the place says otherwise. Its room stays when a refusal
 *  is shown over it, so a short refusal in the place of a long sentence moves nothing either. */
export function AttendanceSubmissionError({ children }: { children: ReactNode }) {
  const error = useContext(SubmissionError);
  return (
    <div className="grid">
      <div className={`[grid-area:1/1] ${error ? 'invisible' : ''}`} aria-hidden={error ? true : undefined}>{children}</div>
      {error && <p role="alert" className="font-medium text-destructive [grid-area:1/1]"><DatabaseErrorText message={error} /></p>}
    </div>
  );
}

export function AttendanceSubmissionButton(props: ComponentProps<typeof Button>) {
  const pending=useContext(SubmissionPending), t=useTranslations('attendanceWorkflow');
  return <Button {...props} type="submit" aria-busy={pending} disabled={pending || props.disabled} pendingLabel={t('submissionSending')} actionKind="submitting"/>;
}

/** 1d8bcf8e — one of several decisions on one form: `name` and `value` are posted when it is pressed. Only the pressed button
 *  shows the work, and each keeps its width, so neither moves the other. */
export function AttendanceDecisionButton({ name, value, disabled, ...props }: Omit<ComponentProps<typeof SteadySubmit>, 'name' | 'value' | 'pendingLabel' | 'labels' | 'aside'> & { name: string; value: string }) {
  const pending = useContext(SubmissionPending), pressed = useContext(SubmissionPressed);
  return <SteadySubmit {...props} name={name} value={value} aria-busy={pending && pressed === value} aside={pending && pressed !== value} disabled={pending || disabled} />;
}
