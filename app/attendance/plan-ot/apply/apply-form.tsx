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
import { OVERTIME_APPLICATION_MAX_DATES, overtimeApplicationDates, type OvertimeApplicationRefusal } from '@/lib/overtime-application';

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
 *
 * Stage 2 — a second date field. From and To ask the page together (`date=…&dateTo=…`; one date carries no `dateTo`). Moving
 * From past To takes To along, because a range that ends before it starts is never meant. A range the form does not take is
 * said on the To field and asks the page for nothing.
 */
const FIRST_DATE = '2000-01-01', LAST_DATE = '2099-12-31';
/** Typing a year passes through 0002, 0020 and 0202; none of those is a day to ask the page for. */
const askable = (value: string) => isCalendarDate(value) && value >= FIRST_DATE && value <= LAST_DATE;

type Range = { from: string; to: string };
type RangeProblem = 'tooLong' | 'toBeforeFrom' | null;
const rangeProblem = ({ from, to }: Range): RangeProblem =>
  !askable(from) || !askable(to) ? null : to < from ? 'toBeforeFrom' : overtimeApplicationDates(from, to) === null ? 'tooLong' : null;

const ApplyDate = createContext<Range & { loading: boolean; problem: RangeProblem; choose: (range: Range) => void }>({ from: '', to: '', loading: false, problem: null, choose: () => {} });

export function ApplyDateScope({ date, dateTo = date, hrefBeforeDate, children }: {
  /** The first and the last date the page was drawn for. */
  date: string;
  dateTo?: string;
  /** The form's own address up to and including `date=`. */
  hrefBeforeDate: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Range | null>(null);
  const [navigating, navigate] = useTransition();
  const asked = useRef<string | null>(null);

  useEffect(() => {
    if (chosen === null) return;
    const key = `${chosen.from}|${chosen.to}`;
    // The page has answered, or the visit ended somewhere else: the fields follow the page again. Only the choice that was
    // answered is dropped: a date changed just as the answer arrives is the newer one, and it stays.
    if (!navigating && (key === `${date}|${dateTo}` || asked.current === key)) {
      asked.current = null;
      setChosen((now) => (now === chosen ? null : now));
      return;
    }
    if (!askable(chosen.from) || !askable(chosen.to) || rangeProblem(chosen) || asked.current === key) return;
    const timer = setTimeout(() => {
      asked.current = key;
      navigate(() => router.replace(`${hrefBeforeDate}${chosen.from}${chosen.to === chosen.from ? '' : `&dateTo=${chosen.to}`}`, { scroll: false }));
    }, 350);
    return () => clearTimeout(timer);
  }, [chosen, date, dateTo, navigating, hrefBeforeDate, router]);

  const { from, to } = chosen ?? { from: date, to: dateTo };
  return (
    <ApplyDate.Provider value={{ from, to, loading: from !== date || to !== dateTo, problem: rangeProblem({ from, to }), choose: setChosen }}>
      {children}
    </ApplyDate.Provider>
  );
}

/** `loading`: another range than the page's own is chosen, so the table on screen is not the one it will submit. `problem`: the
 *  chosen range is not one the form takes. */
export function useApplyRange(): { loading: boolean; problem: string } {
  const t = useTranslations('me');
  const { loading, problem } = useContext(ApplyDate);
  return {
    loading,
    problem: problem === 'toBeforeFrom' ? t('otRangeToBefore') : problem === 'tooLong' ? t('otRangeTooLong', { max: OVERTIME_APPLICATION_MAX_DATES }) : '',
  };
}

function DateInput({ name, label, value, problem, onChange }: { name: string; label: string; value: string; problem: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.setCustomValidity(problem);
  }, [problem]);
  return (
    <Field label={label} required requiredAriaLabel={label}>
      <input
        ref={input}
        type="date"
        name={name}
        required
        min={FIRST_DATE}
        max={LAST_DATE}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
      />
    </Field>
  );
}

export function ApplyDateField() {
  const t = useTranslations('me');
  const { from, to, loading, problem, choose } = useContext(ApplyDate);
  return (
    <DateInput
      name="date"
      label={t('otRangeFrom')}
      value={from}
      problem={loading && !problem && askable(from) && askable(to) ? t('otApplyDateLoading') : ''}
      // One date stays one date, and To never lies before From.
      onChange={(value) => choose({ from: value, to: to === from || (askable(value) && to < value) ? value : to })}
    />
  );
}

export function ApplyDateToField() {
  const t = useTranslations('me');
  const { from, to, choose } = useContext(ApplyDate);
  const { problem } = useApplyRange();
  return (
    <DateInput
      name="dateTo"
      label={t('otRangeTo')}
      value={to}
      problem={problem}
      onChange={(value) => choose({ from, to: value })}
    />
  );
}

/** What the page says about the chosen days. It keeps its place while other days are loading. */
export function ApplyDayDetails({ children }: { children: ReactNode }) {
  const { loading } = useContext(ApplyDate);
  return (
    <div aria-busy={loading} data-apply-day className={`transition-opacity ${loading ? 'opacity-50' : ''}`}>
      {children}
    </div>
  );
}

/** The last refusal, for the table of dates. */
const ApplyRefusal = createContext<OvertimeApplicationRefusal | null>(null);
export function useApplyRefusal(): OvertimeApplicationRefusal | null {
  return useContext(ApplyRefusal);
}

/** Submits through the shared attendance form. An accepted application opens the address the action answers with, inside
 *  the app frame; a refusal is shown on the form, which keeps everything that was entered. */
export function OvertimeApplyForm({ action, className, children }: { action: AttendanceSubmissionAction; className?: string; children: ReactNode }) {
  const router = useRouter();
  const shell = useShellApprovalFacts();
  const showFeedback = useActionFeedbackToast();
  const [refusal, setRefusal] = useState<OvertimeApplicationRefusal | null>(null);
  return (
    <AttendanceSubmissionForm
      action={action}
      className={className}
      errorPlaced
      onRefused={(refused) => setRefusal(refused.dates ?? null)}
      onNavigate={(result) => {
        const target = inAppHref(result.navigate);
        if (!target) return;
        const { href, feedback } = splitActionFeedback(target);
        showFeedback(feedback);
        router.push(href);
        if (result.refreshShellApprovals) void shell?.refresh();
      }}
    >
      <ApplyRefusal.Provider value={refusal}>{children}</ApplyRefusal.Provider>
    </AttendanceSubmissionForm>
  );
}
