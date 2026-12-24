/**
 * Board 9f7e15ef — the application form while it is being filled in: the date field, what stays put when another day is
 * loaded, and what a submission does. The page behind it is a small stand-in that answers router.replace the way the
 * server does: the same tree with another date and another suggested start.
 */
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
const refresh = vi.fn(async () => {});
const feedback = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../components/shell-approval-facts', () => ({ useShellApprovalFacts: () => ({ refresh }) }));
vi.mock('../components/ui/toast-trigger', () => ({ useActionFeedbackToast: () => feedback }));

import { ApplyDateField, ApplyDateScope, ApplyDateToField, ApplyDayDetails, OvertimeApplyForm } from '../app/attendance/plan-ot/apply/apply-form';
import { ApplyDatesProvider } from '../app/attendance/plan-ot/apply/apply-dates';
import { OvertimeDatesTable } from '../app/attendance/plan-ot/apply/dates-table';
import { PlanOtFields } from '../app/attendance/plan-ot/apply/plan-ot-fields';
import { AttendanceSubmissionError, type AttendanceSubmissionAction } from '../components/attendance-submission-form';
import { ACTION_NAVIGATION_FIELD } from '../lib/action-navigation';
import type { OvertimeApplicationRow } from '../lib/overtime-application';

const committed = { knownMinutes: { unit: 'minutes' as const, numerator: '0', denominator: '1' }, unknownDays: 0, formulaDays: 0, legacyDays: 0, complete: true };
/** The day the shift ends later on, so a suggested start that follows the date can be told from one that does not. */
const SHIFT_END: Record<string, string> = { '2027-01-04': '17:30', '2027-01-05': '18:00' };
const PREFIX = '/attendance/plan-ot?apply=1&date=';
/** The table's one row, as the server draws it for the date (several dates: test/overtime-application-form-9f7e15ef.dom.test.tsx). */
const rowOf = (date: string): OvertimeApplicationRow => ({
  date, kind: 'workday', shiftCode: 'DAY', shiftName: 'Day', shiftStart: '08:30', shiftEnd: SHIFT_END[date] ?? null, onLeave: false,
  check: { state: 'available' }, existing: null, backdate: null, payrollClosed: false, nextShiftStart: null, nextPlanStart: null, seen: `seen ${date}`,
});
const months = [{ month: '2027-01', label: 'January 2027', committed, capMinutes: 6240 }];

let answer: ((date: string) => void) | null = null;
function Page({ action }: { action: AttendanceSubmissionAction }) {
  const [date, setDate] = useState('2027-01-04');
  answer = setDate;
  const [rows, setRows] = useState(() => [rowOf(date)]);
  if (rows[0].date !== date) setRows([rowOf(date)]);
  return (
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">
      <OvertimeApplyForm action={action}>
        <ApplyDatesProvider rows={rows} months={months}>
          <ApplyDateScope date={date} hrefBeforeDate={PREFIX}>
            <PlanOtFields dateField={<ApplyDateField />} dateToField={<ApplyDateToField />} />
            <OvertimeDatesTable />
            <ApplyDayDetails><p>Shift of {date}</p></ApplyDayDetails>
          </ApplyDateScope>
        </ApplyDatesProvider>
        <input name="reason" aria-label="Reason" required />
        <input name="attachment" type="file" aria-label="Attachment" />
        <div data-apply-message><AttendanceSubmissionError><p>Nothing refused</p></AttendanceSubmissionError></div>
      </OvertimeApplyForm>
    </NextIntlClientProvider>
  );
}

const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const settle = (ms = 400) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const details = () => document.querySelector('[data-apply-day]')!;
const none: AttendanceSubmissionAction = async () => {};

beforeEach(() => {
  vi.useFakeTimers();
  router.replace.mockImplementation((href: string) => answer!(href.slice(PREFIX.length)));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('choosing a date', () => {
  it('asks the page for that day in place, and keeps everything already entered', async () => {
    render(<Page action={none} />);
    type('plannedEnd', '21:00');
    type('reason', 'Stock count');
    const proof = new File(['proof'], 'proof.pdf', { type: 'application/pdf' });
    fireEvent.change(field('attachment'), { target: { files: [proof] } });
    expect(field('plannedStart').value).toBe('17:30');

    type('date', '2027-01-05');
    await settle();
    expect(router.replace.mock.calls).toEqual([[`${PREFIX}2027-01-05`, { scroll: false }]]);
    expect(router.push).not.toHaveBeenCalled();
    expect(field('date').value).toBe('2027-01-05');
    expect(details().textContent).toBe('Shift of 2027-01-05');
    // The suggested start follows the day; what the employee entered does not move.
    expect(field('plannedStart').value).toBe('18:00');
    expect(field('plannedEnd').value).toBe('21:00');
    expect(field('otMinutes').value).toBe('180');
    expect(field('reason').value).toBe('Stock count');
    expect(field('attachment').files?.[0]).toBe(proof);
  });

  it('never replaces a start time the employee chose', async () => {
    render(<Page action={none} />);
    type('plannedStart', '19:15');
    type('date', '2027-01-05');
    await settle();
    expect(field('plannedStart').value).toBe('19:15');
  });

  it('keeps the day on screen, dimmed, and refuses to submit until the new day is there', async () => {
    render(<Page action={none} />);
    type('reason', 'Stock count');
    const form = field('reason').form!;
    expect(form.checkValidity()).toBe(true);
    const before = document.querySelectorAll('input').length;
    type('date', '2027-01-05');
    expect(details()).toHaveAttribute('aria-busy', 'true');
    expect(details().textContent).toBe('Shift of 2027-01-04');
    expect(document.querySelectorAll('input')).toHaveLength(before);
    expect(form.checkValidity()).toBe(false);
    expect(field('date').validationMessage).toBe(en.me.otApplyDateLoading);
    await settle();
    expect(details()).toHaveAttribute('aria-busy', 'false');
    expect(form.checkValidity()).toBe(true);
  });

  it('asks once for the date that was meant, not for the years passed while typing, and not for an empty box', async () => {
    render(<Page action={none} />);
    for (const partial of ['0002-01-05', '0020-01-05', '0202-01-05']) { type('date', partial); await settle(); }
    type('date', '');
    await settle();
    expect(router.replace).not.toHaveBeenCalled();
    expect(field('reason').form!.checkValidity(), 'an empty date is required').toBe(false);
    type('date', '2027-01-06');
    await settle(100);
    type('date', '2027-01-05');
    await settle();
    expect(router.replace.mock.calls.map(([href]) => href)).toEqual([`${PREFIX}2027-01-05`]);
  });

  it('shows the page’s own date again when the page did not change', async () => {
    router.replace.mockImplementation(() => {});
    render(<Page action={none} />);
    type('date', '2027-01-05');
    await settle();
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(field('date').value).toBe('2027-01-04');
    expect(details()).toHaveAttribute('aria-busy', 'false');
  });
});

describe('submitting', () => {
  it('marks the submission, opens the address it is given, and re-reads the approval badges', async () => {
    const posted: FormData[] = [];
    render(<Page action={async (data) => {
      posted.push(data);
      return { navigate: '/attendance/plan-ot?view=applications&toast=Overtime+plan+submitted', refreshShellApprovals: true };
    }} />);
    type('plannedEnd', '20:00');
    type('reason', 'Stock count');
    await act(async () => { fireEvent.submit(field('reason').form!); });
    expect(Object.fromEntries(posted[0])).toMatchObject({
      [ACTION_NAVIGATION_FIELD]: 'client', date: '2027-01-04', dateTo: '2027-01-04', plannedStart: '17:30', plannedEnd: '20:00', otMinutes: '150', reason: 'Stock count',
    });
    // One date is an application with one date: it goes through the same check on Submit as several do.
    expect(JSON.parse(String(posted[0].get('dates')))).toEqual([{ date: '2027-01-04', start: '17:30', end: '20:00', seen: 'seen 2027-01-04' }]);
    expect(router.push.mock.calls).toEqual([['/attendance/plan-ot?view=applications']]);
    expect(feedback.mock.calls[0][0].get('toast')).toBe('Overtime plan submitted');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('a refusal is read on the form, which keeps its entries and goes nowhere', async () => {
    render(<Page action={async () => ({ error: 'You already have an approved overtime plan.' })} />);
    type('plannedEnd', '20:00');
    type('reason', 'Stock count');
    await act(async () => { fireEvent.submit(field('reason').form!); });
    expect(screen.getByRole('alert')).toHaveTextContent('You already have an approved overtime plan.');
    expect([field('date').value, field('plannedEnd').value, field('reason').value]).toEqual(['2027-01-04', '20:00', 'Stock count']);
    expect(router.push).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does not follow an address outside the application', async () => {
    render(<Page action={async () => ({ navigate: '//evil.example/x' })} />);
    type('reason', 'Stock count');
    await act(async () => { fireEvent.submit(field('reason').form!); });
    expect(router.push).not.toHaveBeenCalled();
  });
});
