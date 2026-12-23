'use client';

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AttendanceSubmissionForm, type AttendanceSubmissionAction } from '@/components/attendance-submission-form';
import { useShellApprovalFacts } from '@/components/shell-approval-facts';
import { Field, inputCls } from '@/components/ui';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { inAppHref, splitActionFeedback } from '@/lib/action-navigation';
import { isCalendarDate } from '@/lib/calendar-date';

/**
 * Board 9f7e15ef — the application form on Self Overtime: a date field instead of the month calendar.
 *
 * The date decides what the server shows beside it (shift, clocking, what is already filed) and the suggested Start
 * Time. Choosing a date therefore asks the page for that day in place: only the page below the app frame is drawn, the
 * form stays mounted, and every time, reason and attachment already entered stays as it is. Nothing is saved.
 *
 * THE FORM HOLDS STILL. The day's details keep their place and dim while the new day loads; no field appears or goes.
 * Submit is not switched off meanwhile: the date field itself refuses, saying why, so nobody files a new date with the
 * previous day's suggested time.
 */
const FIRST_DATE = '2000-01-01', LAST_DATE = '2099-12-31';
/** Typing a year passes through 0002, 0020 and 0202; none of those is a day to ask the page for. */
const askable = (value: string) => isCalendarDate(value) && value >= FIRST_DATE && value <= LAST_DATE;

const ApplyDate = createContext<{ value: string; loading: boolean; choose: (value: string) => void }>({ value: '', loading: false, choose: () => {} });

export function ApplyDateScope({ date, hrefBeforeDate, children }: {
  /** The date the page was drawn for. */
  date: string;
  /** The form's own address up to and including `date=`. */
  hrefBeforeDate: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string | null>(null);
  const [navigating, navigate] = useTransition();
  const asked = useRef<string | null>(null);

  useEffect(() => {
    if (chosen === null) return;
    // The page has answered, or the visit ended somewhere else: the field follows the page again.
    if (!navigating && (chosen === date || asked.current === chosen)) {
      asked.current = null;
      setChosen(null);
      return;
    }
    if (!askable(chosen) || asked.current === chosen) return;
    const timer = setTimeout(() => {
      asked.current = chosen;
      navigate(() => router.replace(`${hrefBeforeDate}${chosen}`, { scroll: false }));
    }, 350);
    return () => clearTimeout(timer);
  }, [chosen, date, navigating, hrefBeforeDate, router]);

  const value = chosen ?? date;
  return <ApplyDate.Provider value={{ value, loading: value !== date, choose: setChosen }}>{children}</ApplyDate.Provider>;
}

export function ApplyDateField() {
  const t = useTranslations('me');
  const { value, loading, choose } = useContext(ApplyDate);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.setCustomValidity(loading && askable(value) ? t('otApplyDateLoading') : '');
  }, [loading, value, t]);
  return (
    <Field label={t('otDateFilterLabel')} required requiredAriaLabel={t('otDateFilterLabel')}>
      <input
        ref={input}
        type="date"
        name="date"
        required
        min={FIRST_DATE}
        max={LAST_DATE}
        value={value}
        onChange={(e) => choose(e.target.value)}
        className={inputCls}
      />
    </Field>
  );
}

/** What the page says about the chosen day. It keeps its place while another day is loading. */
export function ApplyDayDetails({ children }: { children: ReactNode }) {
  const { loading } = useContext(ApplyDate);
  return (
    <div aria-busy={loading} data-apply-day className={`transition-opacity ${loading ? 'opacity-50' : ''}`}>
      {children}
    </div>
  );
}

/** Submits through the shared attendance form. An accepted application opens the address the action answers with, inside
 *  the app frame; a refusal is shown on the form, which keeps everything that was entered. */
export function OvertimeApplyForm({ action, className, children }: { action: AttendanceSubmissionAction; className?: string; children: ReactNode }) {
  const router = useRouter();
  const shell = useShellApprovalFacts();
  const showFeedback = useActionFeedbackToast();
  return (
    <AttendanceSubmissionForm
      action={action}
      className={className}
      onNavigate={(result) => {
        const target = inAppHref(result.navigate);
        if (!target) return;
        const { href, feedback } = splitActionFeedback(target);
        showFeedback(feedback);
        router.push(href);
        if (result.refreshShellApprovals) void shell?.refresh();
      }}
    >
      {children}
    </AttendanceSubmissionForm>
  );
}
