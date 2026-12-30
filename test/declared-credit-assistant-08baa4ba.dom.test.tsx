/** @vitest-environment jsdom */
/**
 * Board 08baa4ba — the Assistant's Replacement Credit where the server asks for days: one field for them, posted as typed and never
 * filled in; the review says the days, what is not known about the overtime, and that more than one day was entered.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HrPreparedPanel } from '../components/assistant/hr-prepared-panel';
import { HR_LEAVE_CREDIT_ACTION } from '../lib/assistant-actions/hr-prepared-contract';
import en from '../messages/en.json';

const employmentId = '60000000-0000-4000-8000-000000000002';
const person = { employmentId, employeeName: 'Fictional Dana', employeeCode: 'E-7', companyName: 'Fictional Sdn Bhd' };
const content = { action: HR_LEAVE_CREDIT_ACTION, contractVersion: 1, employmentId, subjectId: employmentId, workedDate: '2026-10-25', creditedDays: '1.5', reason: 'Fictional stock-take', firstScheduleConsent: false };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const fetcher = vi.fn();
const prepared = (overtimeMinutes: number | null) => ({
  kind: 'prepared',
  review: {
    action: HR_LEAVE_CREDIT_ACTION, contractVersion: 1, actionId: '60000000-0000-4000-8000-000000000001', reviewedDigest: 'e'.repeat(64),
    createdAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), content,
    review: { ...person, subjectId: employmentId, workedDate: content.workedDate, dayType: 'rest_day', creditedDays: 1.5, overtimeMinutes, firstScheduleEligible: false, firstScheduleConsent: false, reason: content.reason },
    consequence: 'hr_leave_credit_banked_overtime_on_date_not_paid',
  },
});
beforeEach(() => { fetcher.mockReset(); vi.stubGlobal('fetch', fetcher); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([
  [null, 'The overtime for this date is not known. This credit takes the place of any overtime pay for it.'],
  [120, 'Overtime pay for this date will be stopped by this credit.'],
])('asks for the days and posts them as typed (overtime %s)', async (overtime, says) => {
  fetcher.mockResolvedValueOnce(json({ kind: 'choices', employees: [person], truncated: false, daysByHr: true })).mockResolvedValueOnce(json(prepared(overtime)));
  render(
    <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en}>
      <HrPreparedPanel action={HR_LEAVE_CREDIT_ACTION} />
    </NextIntlClientProvider>,
  );
  await screen.findByRole('option', { name: /Fictional Dana/ });
  const days = () => screen.getByLabelText('Credited days (entered by you)') as HTMLInputElement;
  await waitFor(() => expect(days()).toBeEnabled());
  expect(screen.queryByLabelText('Start time')).toBeNull();
  expect(days().value).toBe('');
  fireEvent.change(screen.getByLabelText('Employee'), { target: { value: employmentId } });
  fireEvent.change(screen.getByLabelText('Date worked'), { target: { value: content.workedDate } });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: content.reason } });
  const prepare = screen.getByRole('button', { name: 'Review the change' });
  for (const [value, ready] of [['0.3', false], ['31.5', false], ['1.5', true]] as const) {
    fireEvent.change(days(), { target: { value } });
    fireEvent.click(screen.getByLabelText(/I have checked these details/));
    expect(prepare.hasAttribute('disabled'), value).toBe(!ready);
    expect(days().value).toBe(value);
  }
  fireEvent.click(prepare);
  await screen.findByRole('heading', { name: 'Check before you confirm' });
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ action: HR_LEAVE_CREDIT_ACTION, operation: 'prepare', input: content });
  expect(screen.getByText('1.5 day(s)')).toBeTruthy();
  expect(screen.getByText('More than 1 day for one date. Check that 1.5 is what you mean.')).toBeTruthy();
  expect(screen.getByText(says)).toBeTruthy();
});
