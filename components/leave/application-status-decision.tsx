'use client';

/**
 * Board 46df174c — the decision in View Details on Leave > HR > Application History. The buttons, the field for the reason and
 * the Review Dates window are those of Approvals (app/approvals/leave-tables.tsx); this says what the page does with them.
 *
 * Decided: the panel closes and the list is read again, on the same page with the same filters. Refused: the panel stays open,
 * says why and is read again, so that it shows the step the application is at now. While a decision is on its way no other
 * one is sent, however often a button is pressed.
 */
import { unstable_rethrow, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { DecisionGateProvider, type DecisionGate } from '@/app/approvals/decision-gate';
import { inputCls } from '@/components/ui';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { redrawPageKeepingFrame, splitActionFeedback } from '@/lib/action-navigation';
import { useFollowDecision } from './application-status-selection';

/** 0c66303a — the reason for Cancel Leave. Kept here, because the browser empties a form that was sent: after a refusal HR still has the
 *  words they wrote. */
export function CancelReason({ label, placeholder }: { label: string; placeholder: string }) {
  const [reason, setReason] = useState('');
  return (
    <label className="block space-y-1.5 text-sm font-medium">
      <span className="block">{label}</span>
      <input name="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} autoComplete="off" placeholder={placeholder} className={`${inputCls} font-normal`} />
    </label>
  );
}

export function ApplicationDecision({ children }: { children: ReactNode }) {
  const t = useTranslations('leaveApplicationStatus.decide');
  const router = useRouter(), say = useActionFeedbackToast(), follow = useFollowDecision();
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const send: DecisionGate['send'] = async (action, formData) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    let feedback: URLSearchParams;
    try {
      const answer = await action(formData);
      feedback = answer ? splitActionFeedback(answer.navigate).feedback : new URLSearchParams();
    } catch (error) {
      // A session that ended is followed to the sign-in page.
      unstable_rethrow(error);
      feedback = new URLSearchParams({ error: t('unconfirmed') });
    }
    say(feedback);
    if (feedback.has('toast')) follow({ gone: 1, closing: true });
    else {
      redrawPageKeepingFrame(router);
      working.current = false;
      setBusy(false);
    }
  };
  const latest = useRef(send);
  latest.current = send;
  const gate = useMemo<DecisionGate>(() => ({ ready: () => !working.current, fields: {}, steady: true, send: (action, formData) => latest.current!(action, formData) }), []);
  return (
    <DecisionGateProvider value={gate}>
      {/* As the sketch: at the left, and the reason as wide as the panel. */}
      <fieldset disabled={busy} className="min-w-0 [&_.items-end]:items-start [&_.justify-end]:justify-start [&_form:has(textarea)]:w-full [&_textarea]:w-full">{children}</fieldset>
    </DecisionGateProvider>
  );
}
