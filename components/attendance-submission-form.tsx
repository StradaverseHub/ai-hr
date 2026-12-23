'use client';

import { createContext, useContext, useRef, useState, useTransition, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { isActionRedirect } from '@/lib/action-feedback-result';
import { ACTION_NAVIGATION_FIELD, type ActionNavigation } from '@/lib/action-navigation';
import { useTranslations } from 'next-intl';
import { Button } from './ui/button';
import { usePendingAction } from './action-feedback';
import { DatabaseErrorText } from './database-error-text';
const SubmissionPending = createContext(false);

export type AttendanceSubmissionResult = void | { error: string } | ActionNavigation;
export type AttendanceSubmissionAction = (data: FormData) => AttendanceSubmissionResult | Promise<AttendanceSubmissionResult>;

/** Retain the live form (including its selected attachment) when routing cannot be resolved. */
export function AttendanceSubmissionForm({ action, className, children, onSubmitted, onNavigate }: {
  action: AttendanceSubmissionAction;
  className?: string;
  children: ReactNode;
  onSubmitted?: () => void;
  /** 9f7e15ef — given: the submission is marked (lib/action-navigation.ts), so the action answers with where to go, or
   *  with its refusal, instead of redirecting. The app frame is not drawn again and a refused form keeps every entry. */
  onNavigate?: (navigation: ActionNavigation) => void;
}) {
  const t = useTranslations('attendanceWorkflow');
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  usePendingAction(pending,t('submissionSending'),true);
  const inFlight = useRef(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current || pending) return;
    inFlight.current = true;
    const data = new FormData(event.currentTarget);
    if (onNavigate) data.set(ACTION_NAVIGATION_FIELD, 'client');
    start(async () => {
      setError('');
      try {
        const result = await action(data);
        if (result && 'error' in result) setError(result.error);
        else {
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
  return <SubmissionPending.Provider value={pending}><form action={action as (data: FormData) => void | Promise<void>} className={className} onSubmit={submit} aria-busy={pending}>
    {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"><DatabaseErrorText message={error} /></p>}
    <fieldset disabled={pending} className="m-0 min-w-0 space-y-2.5 border-0 p-0">{children}</fieldset>
  </form></SubmissionPending.Provider>;
}

export function AttendanceSubmissionButton(props: ComponentProps<typeof Button>) {
  const pending=useContext(SubmissionPending), t=useTranslations('attendanceWorkflow');
  return <Button {...props} type="submit" aria-busy={pending} disabled={pending || props.disabled} pendingLabel={t('submissionSending')} actionKind="submitting"/>;
}
