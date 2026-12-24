/**
 * r389 bc3e203d · c507f512 · 2af612d5 · REPLACEMENT CREDIT REQUEST — what the island DRAWS from the rows the server
 * hands it.
 *
 * The rows here are literal fixtures in the exact shape `creditRequestRows` returns (the DB half is
 * test/r389-leave-credit-history.test.ts, which drives the kernel; the join is test/credit-request-rows-c507f512.test.ts).
 * This file pins the screen's promises that no read can see: the approved mock-up's nine columns, "—" where a column
 * does not apply, a plus and a minus amount, no approval status on an adjustment, the reversal line under the credit's
 * amount, Cancel on a pending row only and naming every date it withdraws, the read-only View panel with only the
 * fields that apply, and no used, remaining or usage figure anywhere. Then it renders all of it in six locales and
 * fails on any missing message — the MISSING_MESSAGE class that passes tsc and the suite.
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
import { CreditFilterPanel, CreditRequestTable } from '../components/leave/leave-credit-history';
import type { CreditRequestRow } from '../lib/leave-credit-history';

const row = (over: Partial<CreditRequestRow> & Pick<CreditRequestRow, 'rowId' | 'kind' | 'source' | 'date' | 'workedDate'>): CreditRequestRow => ({
  requestId: null, requestRef: null, dayType: 'rest_day', requestedDays: null, creditedDays: null, expiresOn: null, status: null, reversedOn: null,
  fromTime: null, toTime: null, hours: null, reason: null, remarks: null, shiftEnd: null, actualClockOut: null, eligibleMinutes: null,
  actedOn: null, actedTime: null, actedByName: null, reverses: null, ...over,
});
const request = (id: string, over: Partial<CreditRequestRow> & Pick<CreditRequestRow, 'rowId' | 'date' | 'workedDate' | 'status'>) =>
  row({ kind: 'request', source: 'request', requestId: id, requestRef: id.slice(0, 8).toUpperCase(), requestedDays: 1, reason: 'Month-end payroll closing', ...over });

const PENDING_ID = '3f9a2c1d-0000-4000-8000-000000000001';
const PENDING = request(PENDING_ID, {
  rowId: 'l-pend', date: '2026-12-20', workedDate: '2026-12-19', status: 'pending', dayType: 'workday', requestedDays: 0.37,
  fromTime: '18:00:00', toTime: '22:00:00', hours: 4, shiftEnd: '18:00:00', actualClockOut: '22:05:00', eligibleMinutes: 240,
});
// A second date in the SAME pending request: Cancel must name both.
const PENDING_TWIN = request(PENDING_ID, { rowId: 'l-pend-2', date: '2026-12-20', workedDate: '2026-12-18', status: 'pending' });
const APPROVED = request('5b000000-0000-4000-8000-000000000003', {
  rowId: 'l-app', date: '2026-11-29', workedDate: '2026-11-28', status: 'approved', requestedDays: 2, creditedDays: 1.25, expiresOn: '2027-03-02',
  actedOn: '2026-12-02', actedTime: '09:42', actedByName: 'Daniel Tan', remarks: 'Approved — month-end closing.',
});
/** Approved, and the record does not hold what was asked. */
const APPROVED_UNKNOWN = request('5c000000-0000-4000-8000-000000000009', { rowId: 'l-unk', date: '2026-11-21', workedDate: '2026-11-20', status: 'approved', requestedDays: null, creditedDays: 0.5, expiresOn: '2027-02-20', actedOn: '2026-11-22', actedTime: '09:00' });
const BY_HR = row({
  rowId: 'a-hr', kind: 'credit', source: 'hr', date: '2026-11-16', workedDate: '2026-11-14', creditedDays: 0.37, expiresOn: '2027-02-16', reversedOn: '2026-11-17',
  actedOn: '2026-11-16', actedTime: '10:00', actedByName: 'Hana Grants', reason: 'Stocktake on a rest day', remarks: 'Agreed by phone',
});
const TAKEN_BACK = row({
  rowId: 'a-hr:reversal', kind: 'deduction', source: 'hr', date: '2026-11-17', workedDate: '2026-11-14', creditedDays: -0.37,
  actedOn: '2026-11-17', actedTime: '09:32', actedByName: 'Nora Payroll', reason: 'Entered for the wrong date', reverses: { days: 0.37, on: '2026-11-16' },
});
const FROM_ROSTER = row({ rowId: 'a-ros', kind: 'credit', source: 'roster', date: '2026-11-08', workedDate: '2026-11-07', creditedDays: 1, expiresOn: '2027-02-08', actedOn: '2026-11-08', actedTime: '08:00' });
const FROM_ATTENDANCE = row({ rowId: 'a-att', kind: 'credit', source: 'attendance', date: '2026-11-03', workedDate: '2026-11-01', creditedDays: 0.5, expiresOn: '2027-02-03', actedOn: '2026-11-03', actedTime: '08:00', hours: 4 });
const REVERSED = request('6c000000-0000-4000-8000-000000000004', {
  rowId: 'l-rev', date: '2026-09-01', workedDate: '2026-08-31', status: 'approved', requestedDays: 0.5, creditedDays: 0.5, expiresOn: '2026-12-03',
  reversedOn: '2026-10-05', actedOn: '2026-09-03', actedTime: '12:00',
});
const REJECTED = request('4a000000-0000-4000-8000-000000000002', {
  rowId: 'l-rej', date: '2026-08-10', workedDate: '2026-08-09', status: 'rejected', actedOn: '2026-08-12', actedTime: '10:15', actedByName: 'Daniel Tan',
  remarks: 'You were rostered to work that day.',
});
const CANCELLED = request('7d000000-0000-4000-8000-000000000005', { rowId: 'l-can', date: '2026-07-20', workedDate: '2026-07-18', status: 'cancelled', actedOn: '2026-07-21', actedTime: '11:00' });
const UNRECORDED = row({ rowId: 'a-old', kind: 'credit', source: 'other', date: '2025-06-03', workedDate: '2025-06-01', creditedDays: 1, expiresOn: '2025-09-03', actedOn: '2025-06-03', actedTime: '08:00' });
/** An older Leave Adjustments deduction: no date worked, no day type, nobody recorded, and it counts from another day. */
const OLD_DEDUCTION = row({ rowId: 'g-old', kind: 'deduction', source: 'hr', date: '2025-01-01', workedDate: null, dayType: null, creditedDays: -2, actedOn: '2025-01-15', actedTime: '14:05', reason: 'Counted twice' });
const ROWS = [PENDING, PENDING_TWIN, APPROVED, APPROVED_UNKNOWN, TAKEN_BACK, BY_HR, FROM_ROSTER, FROM_ATTENDANCE, REVERSED, REJECTED, CANCELLED, UNRECORDED, OLD_DEDUCTION];

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const noop = async () => {};
afterEach(cleanup);

function show(locale: Locale = 'en', errors: string[] = []) {
  return render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => errors.push(`${e.code}: ${e.message}`)} getMessageFallback={({ key }) => `!!${key}`}>
      <CreditRequestTable rows={ROWS} employee={{ name: 'Aisyah Statuses', code: 'FX-0110' }} requestDates={{ [PENDING_ID]: [PENDING_TWIN.workedDate!, PENDING.workedDate!] }} cancelAction={noop} back="status=pending&size=20" />
    </NextIntlClientProvider>,
  );
}
const tableRows = () => within(screen.getByTestId('lch-table')).getAllByTestId('lch-row');
const rowOf = (r: CreditRequestRow) => tableRows()[ROWS.indexOf(r)];
const cells = (r: CreditRequestRow) => within(rowOf(r)).getAllByRole('cell').slice(0, 8).map((c) => c.textContent);
/** Open View on a row and read its panel as [section title, [label, value][]][]. */
const panelOf = (r: CreditRequestRow) => {
  fireEvent.click(within(rowOf(r)).getByTestId('lch-view'));
  const panel = screen.getByRole('dialog');
  const sections = [...panel.querySelectorAll('section')].map((section) => [
    section.querySelector('h3')!.textContent,
    [...section.querySelectorAll('dl > div')].map((pair) => [pair.querySelector('dt')!.textContent, pair.querySelector('dd')!.textContent]),
  ]);
  return { panel, sections };
};
const EMPLOYEE = ['Employee', 'Aisyah Statuses · FX-0110'];

describe('2af612d5 · the Replacement Credit Request table', () => {
  it('has the mock-up’s columns, and a dash in every one that does not apply', () => {
    show();
    const heads = within(screen.getByTestId('lch-table')).getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual(['Date', 'Date Worked', 'Day Type', 'Requested (days)', 'Credited / Deducted (days)', 'Expiry Date', 'Approval Status', 'Source', 'Actions']);
    expect(tableRows()).toHaveLength(ROWS.length);
    expect(cells(PENDING)).toEqual(['20-Dec-2026', '19-Dec-2026', 'Working day', '0.37', '—', '—', 'Pending', 'Employee Request']);
    expect(cells(APPROVED)).toEqual(['29-Nov-2026', '28-Nov-2026', 'Rest day', '2.00', '+1.25', '02-Mar-2027', 'Approved', 'Employee Request']);
    expect(cells(APPROVED_UNKNOWN).slice(3, 5), 'the approved figure never stands in for the requested one').toEqual(['—', '+0.50']);
    expect(cells(REJECTED)).toEqual(['10-Aug-2026', '09-Aug-2026', 'Rest day', '1.00', '—', '—', 'Rejected', 'Employee Request']);
    expect(cells(CANCELLED).slice(3, 7)).toEqual(['1.00', '—', '—', 'Cancelled']);
    expect(cells(OLD_DEDUCTION)).toEqual(['01-Jan-2025', '—', '—', '—', '−2.00', '—', '—', 'HR Adjustment']);
  });

  it('an adjustment has its source and its signed amount, and no approval status', () => {
    show();
    for (const [r, source, amount] of [[TAKEN_BACK, 'HR Adjustment', '−0.37'], [FROM_ROSTER, 'Roster', '+1.00'], [FROM_ATTENDANCE, 'Attendance', '+0.50'], [UNRECORDED, '—', '+1.00']] as const) {
      expect([cells(r)[3], cells(r)[4], cells(r)[6], cells(r)[7]], r.rowId).toEqual(['—', amount, '—', source]);
      expect(within(rowOf(r)).queryByTestId('lch-approval-badge')).toBeNull();
      expect(within(rowOf(r)).queryByTestId('lch-cancel')).toBeNull();
    }
  });

  it('a credit HR took back says so under its amount, on a request and on an HR credit, and on no other row', () => {
    show();
    expect(within(rowOf(REVERSED)).getByTestId('lch-approval-badge').textContent).toBe('Approved');
    expect(cells(REVERSED)[4]).toBe('+0.50Reversed by HR on 05-Oct-2026');
    expect(cells(BY_HR)[4]).toBe('+0.37Reversed by HR on 17-Nov-2026');
    expect(within(screen.getByTestId('lch-table')).getAllByTestId('lch-reversed')).toHaveLength(2);
  });

  it('offers Cancel on pending rows only, and the confirmation names every date it withdraws', () => {
    show();
    const cancels = within(screen.getByTestId('lch-table')).getAllByTestId('lch-cancel');
    expect(cancels).toHaveLength(2); // the two dates of the one pending request
    for (const r of ROWS.filter((x) => x.status !== 'pending')) expect(within(rowOf(r)).queryByTestId('lch-cancel'), r.rowId).toBeNull();
    const form = cancels[0].closest('form')!;
    expect((form.querySelector('input[name="requestId"]') as HTMLInputElement).value).toBe(PENDING_ID);
    expect((form.querySelector('input[name="back"]') as HTMLInputElement).value).toBe('status=pending&size=20');
    fireEvent.click(cancels[0]);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Cancel this Replacement Credit request?');
    expect(dialog.textContent).toContain('18-Dec-2026, 19-Dec-2026');
  });

  it('each View button says which record it opens', () => {
    show();
    const names = tableRows().map((tr) => within(tr).getByTestId('lch-view').getAttribute('aria-label'));
    expect(names[0]).toBe('View the Replacement Credit request for 19-Dec-2026');
    expect(names[ROWS.indexOf(TAKEN_BACK)]).toBe('View HR Adjustment, −0.37 on 17-Nov-2026');
    expect(names[ROWS.indexOf(BY_HR)]).toBe('View HR Adjustment, +0.37 on 16-Nov-2026');
    expect(new Set(names).size).toBe(ROWS.length);
  });

  it('the cards hold the same facts, with the source where an adjustment has no status', () => {
    show();
    const card = (r: CreditRequestRow) => within(screen.getByTestId('lch-cards')).getAllByTestId('lch-card')[ROWS.indexOf(r)].textContent;
    expect(card(PENDING)).toBe('19-Dec-2026PendingDate20-Dec-2026Day TypeWorking dayRequested (days)0.37Credited / Deducted (days)—ViewCancel');
    expect(card(TAKEN_BACK)).toBe('14-Nov-2026HR AdjustmentDate17-Nov-2026Day TypeRest dayRequested (days)—Credited / Deducted (days)−0.37View');
  });
});

describe('2af612d5 · View', () => {
  it('a pending request: what was asked, the attendance recorded with it, and nothing about a decision there is not', () => {
    show();
    const { panel, sections } = panelOf(PENDING);
    expect(within(panel).getByTestId('lch-drawer').textContent).toBe('Employee Request · 3F9A2C1DDate Worked 19-Dec-2026');
    expect(sections).toEqual([
      ['Request information', [EMPLOYEE, ['Request date', '20-Dec-2026'], ['Date Worked', '19-Dec-2026'], ['Day Type', 'Working day'], ['Extended Hours(eligible hours)', '18:00 – 22:00 · 4.0h'], ['Requested', '0.37 days'], ['Reason', 'Month-end payroll closing']]],
      ['Attendance recorded with the request', [['Scheduled shift end', '18:00'], ['Actual clock-out', '22:05'], ['Eligible minutes', '240']]],
      ['Approval information', [['Approval Status', 'Pending']]],
    ]);
  });

  it('an approved request: the days asked beside the days approved, who approved it and when, and no attendance section when none was recorded', () => {
    show();
    const { panel, sections } = panelOf(APPROVED);
    expect(within(panel).queryByTestId('lch-attendance')).toBeNull();
    expect(sections).toEqual([
      ['Request information', [EMPLOYEE, ['Request date', '29-Nov-2026'], ['Date Worked', '28-Nov-2026'], ['Day Type', 'Rest day'], ['Requested', '2.00 days'], ['Reason', 'Month-end payroll closing']]],
      ['Approval information', [['Approval Status', 'Approved'], ['Approval date', '02-Dec-2026 09:42'], ['Approved by', 'Daniel Tan'], ['Approved amount', '+1.25 days'], ['Expiry Date', '02-Mar-2027'], ['Approval remarks', 'Approved — month-end closing.']]],
    ]);
  });

  it('a request whose figure is not recorded leaves Requested out; a rejected and a cancelled one say so and credit nothing', () => {
    show();
    expect(panelOf(APPROVED_UNKNOWN).sections[0][1]).not.toContainEqual(expect.arrayContaining(['Requested']));
    expect(panelOf(REJECTED).sections.at(-1)).toEqual(['Approval information', [['Approval Status', 'Rejected'], ['Rejected on', '12-Aug-2026 10:15'], ['Rejected by', 'Daniel Tan'], ['Approval remarks', 'You were rostered to work that day.']]]);
    expect(panelOf(CANCELLED).sections.at(-1)).toEqual(['Approval information', [['Approval Status', 'Cancelled'], ['Cancelled on', '21-Jul-2026 11:00']]]);
    expect(within(panelOf(REVERSED).panel).getByTestId('lch-approval').textContent).toContain('Reversed by HR on 05-Oct-2026. This credit can no longer be used.');
  });

  it('a credit HR added: HR adjustment information alone, with who, when, why and the remarks', () => {
    show();
    const { panel, sections } = panelOf(BY_HR);
    expect(within(panel).getByTestId('lch-drawer').textContent).toBe('HR AdjustmentAdd Credit');
    expect(sections).toEqual([['HR adjustment information', [
      EMPLOYEE, ['Adjustment type', 'Add Credit'], ['Date Worked', '14-Nov-2026'], ['Day Type', 'Rest day'], ['Adjustment amount', '+0.37 days'], ['Expiry Date', '16-Feb-2027'],
      ['Created by', 'Hana Grants'], ['Created date', '16-Nov-2026 10:00'], ['Reason', 'Stocktake on a rest day'], ['Remarks', 'Agreed by phone'],
    ]]]);
  });

  it('a credit HR took back: Deduct Credit, the reason, the name, and which credit it reverses', () => {
    show();
    const { panel, sections } = panelOf(TAKEN_BACK);
    expect(within(panel).getByTestId('lch-drawer').textContent).toBe('HR AdjustmentDeduct Credit');
    expect(sections).toEqual([['HR adjustment information', [
      EMPLOYEE, ['Adjustment type', 'Deduct Credit'], ['Date Worked', '14-Nov-2026'], ['Day Type', 'Rest day'], ['Adjustment amount', '−0.37 days'],
      ['Created by', 'Nora Payroll'], ['Created date', '17-Nov-2026 09:32'], ['Reason', 'Entered for the wrong date'], ['Reverses', 'Credit of +0.37 days added on 16-Nov-2026'],
    ]]]);
  });

  it('an older deduction leaves out what it never recorded, and says from which day it counts', () => {
    show();
    expect(panelOf(OLD_DEDUCTION).sections).toEqual([['HR adjustment information', [
      EMPLOYEE, ['Adjustment type', 'Deduct Credit'], ['Adjustment amount', '−2.00 days'], ['Created date', '15-Jan-2025 14:05'], ['Effective date', '01-Jan-2025'], ['Reason', 'Counted twice'],
    ]]]);
  });

  it('a credit from the roster or attendance is neither a request nor an HR adjustment', () => {
    show();
    const { panel, sections } = panelOf(FROM_ATTENDANCE);
    expect(within(panel).getByTestId('lch-drawer').textContent).toBe('AttendanceDate Worked 01-Nov-2026');
    expect(sections).toEqual([['Credit information', [EMPLOYEE, ['Date Worked', '01-Nov-2026'], ['Day Type', 'Rest day'], ['Extended Hours', '4.0h'], ['Credited amount', '+0.50 days'], ['Expiry Date', '03-Feb-2027'], ['Created date', '03-Nov-2026 08:00']]]]);
    expect(panel.textContent).not.toMatch(/Adjustment|Approval/);
  });

  it('no panel has an empty field, and none says how much of a credit was used or is left', () => {
    show();
    for (const r of ROWS) for (const [, pairs] of panelOf(r).sections) {
      expect((pairs as string[][]).length, r.rowId).toBeGreaterThan(0);
      for (const [label, value] of pairs as string[][]) expect(value, `${r.rowId} ${label}`).toMatch(/[^\s—]/);
    }
    const text = document.body.textContent!.replaceAll('This credit can no longer be used.', '');
    expect(text).toContain('HR Adjustment');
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

describe('2af612d5 · the filters on a phone', () => {
  const panel = (active: number) => render(
    <NextIntlClientProvider locale="en" messages={en}><CreditFilterPanel active={active}><input aria-label="field" defaultValue="" /></CreditFilterPanel></NextIntlClientProvider>,
  );
  it('open and close from one button that says how many are set, and what was typed is still there', () => {
    panel(2);
    const button = screen.getByTestId('lch-filters-toggle'), region = document.getElementById(button.getAttribute('aria-controls')!)!;
    expect(button.textContent).toBe('Filters2');
    expect([button.getAttribute('aria-expanded'), region.className.split(' ').includes('hidden')]).toEqual(['false', true]);
    fireEvent.click(button);
    expect([button.getAttribute('aria-expanded'), region.className.split(' ').includes('hidden')]).toEqual(['true', false]);
    fireEvent.change(screen.getByLabelText('field'), { target: { value: 'typed' } });
    fireEvent.click(button);
    expect((screen.getByLabelText('field') as HTMLInputElement).value).toBe('typed');
    // From a tablet up the fields are always shown and the button is not there.
    expect(button.className).toContain('md:hidden');
    expect(region.className).toContain('md:block');
  });

  it('with no filter set the button is the word alone', () => {
    panel(0);
    expect(screen.getByTestId('lch-filters-toggle').textContent).toBe('Filters');
  });
});
