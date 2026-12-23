/**
 * r389 bc3e203d · c507f512 · REPLACEMENT CREDIT REQUEST — what the island DRAWS from the rows the server hands it.
 *
 * The rows here are literal fixtures in the exact shape `creditRequestRows` returns (the DB half is
 * test/r389-leave-credit-history.test.ts, which drives the kernel; the join is test/credit-request-rows-c507f512.test.ts).
 * This file pins the screen's promises that no read can see: the approved mock-up's six columns, "—" for the three
 * approval columns unless approved, where a credit nobody requested came from in place of a submitted date, the
 * reversal line under Approved, Cancel on a pending row only and naming every date it withdraws, the read-only View
 * panel, and no used, remaining or usage figure anywhere. Then it renders all of it in six locales and fails on any
 * missing message — the MISSING_MESSAGE class that passes tsc and the suite.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
import { CreditRequestTable } from '../components/leave/leave-credit-history';
import type { CreditRequestRow } from '../lib/leave-credit-history';
import { formatDmy } from '../lib/date-display';

const row = (over: Partial<CreditRequestRow> & Pick<CreditRequestRow, 'rowId' | 'workedDate' | 'status'>): CreditRequestRow => ({
  requestId: null, requestRef: null, submittedOn: null, source: null, approvedOn: null, approvedDays: null, expiresOn: null, reversedOn: null,
  dayType: 'rest_day', fromTime: null, toTime: null, hours: null, reason: 'Month-end payroll closing', shiftEnd: null, actualClockOut: null,
  eligibleMinutes: null, decidedOn: null, decidedTime: null, decidedByName: null, decisionNote: null, ...over,
});
const request = (id: string, over: Partial<CreditRequestRow> & Pick<CreditRequestRow, 'rowId' | 'workedDate' | 'status'>) =>
  row({ requestId: id, requestRef: id.slice(0, 8).toUpperCase(), ...over });

const PENDING_ID = '3f9a2c1d-0000-4000-8000-000000000001';
const PENDING = request(PENDING_ID, {
  rowId: 'l-pend', workedDate: '2026-12-19', status: 'pending', submittedOn: '2026-12-20', dayType: 'workday',
  fromTime: '18:00:00', toTime: '22:00:00', hours: 4, shiftEnd: '18:00:00', actualClockOut: '22:05:00', eligibleMinutes: 240,
});
// A second date in the SAME pending request: Cancel must name both.
const PENDING_TWIN = request(PENDING_ID, { rowId: 'l-pend-2', workedDate: '2026-12-18', status: 'pending', submittedOn: '2026-12-20' });
const APPROVED = request('5b000000-0000-4000-8000-000000000003', {
  rowId: 'l-app', workedDate: '2026-11-28', status: 'approved', submittedOn: '2026-11-29', approvedOn: '2026-12-02', approvedDays: 1, expiresOn: '2027-03-02',
  decidedOn: '2026-12-02', decidedTime: '09:42', decidedByName: 'Daniel Tan', decisionNote: 'Approved — month-end closing.',
});
const BY_HR = row({
  rowId: 'a-hr', workedDate: '2026-11-14', status: 'approved', source: 'hr', approvedOn: '2026-11-16', approvedDays: 1, expiresOn: '2027-02-16',
  decidedOn: '2026-11-16', decidedTime: '10:00', decidedByName: 'Hana Grants', reason: 'Stocktake on a rest day',
});
const FROM_ROSTER = row({ rowId: 'a-ros', workedDate: '2026-11-07', status: 'approved', source: 'roster', approvedOn: '2026-11-08', approvedDays: 1, expiresOn: '2027-02-08', decidedOn: '2026-11-08', decidedTime: '08:00' });
const FROM_ATTENDANCE = row({ rowId: 'a-att', workedDate: '2026-11-01', status: 'approved', source: 'attendance', approvedOn: '2026-11-03', approvedDays: 0.5, expiresOn: '2027-02-03', decidedOn: '2026-11-03', decidedTime: '08:00', hours: 4 });
const UNRECORDED = row({ rowId: 'a-old', workedDate: '2025-06-01', status: 'approved', source: 'other', approvedOn: '2025-06-03', approvedDays: 1, expiresOn: '2025-09-03', decidedOn: '2025-06-03', decidedTime: '08:00' });
const REVERSED = request('6c000000-0000-4000-8000-000000000004', {
  rowId: 'l-rev', workedDate: '2026-08-31', status: 'approved', submittedOn: '2026-09-01', approvedOn: '2026-09-03', approvedDays: 0.5, expiresOn: '2026-12-03',
  reversedOn: '2026-10-05', decidedOn: '2026-09-03', decidedTime: '12:00',
});
const REJECTED = request('4a000000-0000-4000-8000-000000000002', {
  rowId: 'l-rej', workedDate: '2026-08-09', status: 'rejected', submittedOn: '2026-08-10', decidedOn: '2026-08-12', decidedTime: '10:15',
  decisionNote: 'You were rostered to work that day.',
});
const CANCELLED = request('7d000000-0000-4000-8000-000000000005', { rowId: 'l-can', workedDate: '2026-07-18', status: 'cancelled', submittedOn: '2026-07-20', decidedOn: '2026-07-21', decidedTime: '11:00' });
const ROWS = [PENDING, PENDING_TWIN, APPROVED, BY_HR, FROM_ROSTER, FROM_ATTENDANCE, UNRECORDED, REVERSED, REJECTED, CANCELLED];

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const noop = async () => {};
afterEach(cleanup);

function show(locale: Locale = 'en', errors: string[] = []) {
  return render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => errors.push(`${e.code}: ${e.message}`)} getMessageFallback={({ key }) => `!!${key}`}>
      <CreditRequestTable rows={ROWS} requestDates={{ [PENDING_ID]: [PENDING_TWIN.workedDate, PENDING.workedDate] }} cancelAction={noop} back="status=pending&size=20" />
    </NextIntlClientProvider>,
  );
}
const tableRows = () => within(screen.getByTestId('lch-table')).getAllByTestId('lch-row');
const rowOf = (r: CreditRequestRow) => tableRows().find((tr) => tr.textContent?.includes(formatDmy(r.workedDate)))!;
const cells = (r: CreditRequestRow) => within(rowOf(r)).getAllByRole('cell').slice(0, 5).map((c) => c.textContent);

describe('c507f512 · the Replacement Credit Request table', () => {
  it('has the mock-up’s columns, and the three approval ones stay empty until the request is approved', () => {
    show();
    const heads = within(screen.getByTestId('lch-table')).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual(['Date Worked', 'Submitted Date', 'Approved Date', 'Approved Credit', 'Expiry Date', 'Status', 'View']);
    expect(tableRows()).toHaveLength(ROWS.length);
    expect(cells(PENDING)).toEqual(['19-Dec-2026', '20-Dec-2026', '—', '—', '—']);
    expect(cells(REJECTED)).toEqual(['09-Aug-2026', '10-Aug-2026', '—', '—', '—']);
    expect(cells(CANCELLED)).toEqual(['18-Jul-2026', '20-Jul-2026', '—', '—', '—']);
    const approved = cells(APPROVED);
    expect([approved[0], approved[1], approved[2], approved[4]]).toEqual(['28-Nov-2026', '29-Nov-2026', '02-Dec-2026', '02-Mar-2027']);
    expect(approved[3]).toMatch(/^1\.00 days?$/);
    expect(cells(REVERSED)[3]).toMatch(/^0\.50 days?$/);
    expect(within(rowOf(PENDING)).getByTestId('lch-approval-badge').textContent).toBe('Pending');
    expect(within(rowOf(REJECTED)).getByTestId('lch-approval-badge').textContent).toBe('Rejected');
    expect(within(rowOf(CANCELLED)).getByTestId('lch-approval-badge').textContent).toBe('Cancelled');
  });

  it('a credit nobody requested is Approved, with where it came from in place of the submitted date', () => {
    show();
    for (const [r, source] of [[BY_HR, 'Added by HR'], [FROM_ROSTER, 'Roster'], [FROM_ATTENDANCE, 'Attendance'], [UNRECORDED, '—']] as const) {
      expect(cells(r)[1], r.rowId).toBe(source);
      expect(within(rowOf(r)).getByTestId('lch-approval-badge').textContent).toBe('Approved');
      expect(within(rowOf(r)).queryByTestId('lch-cancel')).toBeNull();
    }
  });

  it('a credit HR reversed says so in a small line under Approved, and no other row has that line', () => {
    show();
    expect(within(rowOf(REVERSED)).getByTestId('lch-approval-badge').textContent).toBe('Approved');
    expect(within(rowOf(REVERSED)).getByTestId('lch-reversed').textContent).toBe('Reversed by HR on 05-Oct-2026. This credit can no longer be used.');
    expect(within(screen.getByTestId('lch-table')).getAllByTestId('lch-reversed')).toHaveLength(1);
  });

  it('offers Cancel on pending rows only, and the confirmation names every date it withdraws', () => {
    show();
    const cancels = within(screen.getByTestId('lch-table')).getAllByTestId('lch-cancel');
    expect(cancels).toHaveLength(2); // the two dates of the one pending request
    for (const r of [APPROVED, REJECTED, CANCELLED, REVERSED]) expect(within(rowOf(r)).queryByTestId('lch-cancel'), r.rowId).toBeNull();
    const form = cancels[0].closest('form')!;
    expect((form.querySelector('input[name="requestId"]') as HTMLInputElement).value).toBe(PENDING_ID);
    expect((form.querySelector('input[name="back"]') as HTMLInputElement).value).toBe('status=pending&size=20');
    fireEvent.click(cancels[0]);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Cancel this Replacement Credit request?');
    expect(dialog.textContent).toContain('18-Dec-2026, 19-Dec-2026');
  });

  it('View on a pending request: day type, hours, reason, the attendance recorded with it and one waiting step', () => {
    show();
    fireEvent.click(within(rowOf(PENDING)).getByTestId('lch-view'));
    const panel = screen.getByRole('dialog');
    expect(panel.textContent).toContain('Replacement Credit request · Request 3F9A2C1D');
    expect(panel.textContent).toContain('Working day');
    expect(panel.textContent).toContain('18:00 – 22:00 · 4.0h');
    expect(panel.textContent).toContain('Month-end payroll closing');
    const att = within(panel).getByTestId('lch-attendance');
    expect(att.textContent).toContain('22:05');
    expect(att.textContent).toContain('240');
    const appr = within(panel).getByTestId('lch-approval');
    expect(appr.textContent).toContain('Waiting for approval');
    // Undecided: the level, and no name.
    expect(within(appr).getByTestId('lch-approval-level').textContent).toBe('Level 1');
  });

  it('View on an approved request: who approved it and when, the remarks, and what was approved', () => {
    show();
    fireEvent.click(within(rowOf(APPROVED)).getByTestId('lch-view'));
    const panel = screen.getByRole('dialog');
    expect(within(within(panel).getByTestId('lch-attendance')).getAllByText('Not recorded with this request')).toHaveLength(3);
    const appr = within(panel).getByTestId('lch-approval');
    expect(appr.textContent).toContain('Approved · 02-Dec-2026 09:42');
    // r389 / migration 0512 — the approver's name beside the level.
    expect(within(appr).getByTestId('lch-approval-level').textContent).toBe('Level 1 · Daniel Tan');
    expect(appr.textContent).toContain('Approved — month-end closing.');
    expect(appr.textContent).toContain('02-Mar-2027');
  });

  it('View on a credit HR added: who added it and why, with no attendance section and no approval level', () => {
    show();
    fireEvent.click(within(rowOf(BY_HR)).getByTestId('lch-view'));
    const panel = screen.getByRole('dialog');
    expect(panel.textContent).toContain('Added by HR');
    expect(panel.textContent).toContain('Stocktake on a rest day');
    expect(panel.textContent).toContain('Hana Grants');
    expect(within(panel).queryByTestId('lch-attendance')).toBeNull();
    expect(within(panel).queryByTestId('lch-approval-level')).toBeNull();
  });

  it('says nothing about how much of a credit was used or is left: not in the table, the cards or any panel', () => {
    show();
    for (const r of ROWS) fireEvent.click(within(rowOf(r)).getByTestId('lch-view'));
    const text = document.body.textContent!.replaceAll('This credit can no longer be used.', '');
    expect(text).toContain('Added by HR');
    expect(text).not.toMatch(/\bused\b|remaining|available|days? left|usage|RM\s?\d/i);
  });

  it('renders the table and every panel in all six locales without a missing or broken message', () => {
    for (const locale of Object.keys(CATALOGUES) as Locale[]) {
      const errors: string[] = [];
      const view = show(locale, errors);
      for (const r of ROWS) fireEvent.click(within(rowOf(r)).getByTestId('lch-view'));
      expect(errors, locale).toEqual([]);
      expect(document.body.textContent, locale).not.toContain('!!');
      view.unmount();
    }
  });
});
