/**
 * Board 3f49a779, point 2 — View Attendance Records: what attendance holds for one date of the form, opened over the page and
 * for reading only. Fictional people, places and dates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AttendanceRecordsView } from '../lib/leave-credit-grant';
import {
  CATALOGUES,
  EMPLOYEES,
  LOCALES,
  REST_DATE,
  WORK_DATE,
  at,
  dateInput,
  dayFacts,
  enterDate,
  enterTimes,
  mountGrantRows,
  posted,
  recordsOf,
  submitButton,
} from './helpers/replacement-credit-grant';

beforeEach(() => vi.stubGlobal('matchMedia', (media: string) => ({ matches: media.includes('reduce'), media, addEventListener() {}, removeEventListener() {} })));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type ClockRow = AttendanceRecordsView['records'][number];
const clock = (direction: ClockRow['direction'], at: string, place: string | null = 'Fictional Site A', nextDay = false): ClockRow => ({ at, direction, place, nextDay });
const press = (element: Element) => act(async () => void fireEvent.click(element));
const plain = (text: string) => text.replace(/<\/?b>/g, '');
const panel = () => screen.getByRole('dialog');
const state = () => within(panel()).getByTestId('attendance-records-state');
const lines = () => within(panel()).queryAllByTestId('attendance-records-line').map((line) => within(line).getAllByRole('cell').slice(1).map((cell) => cell.textContent));
const comparison = () => within(within(panel()).getByTestId('attendance-records-compare')).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent));

async function openPanel(row = 0) {
  const button = at<HTMLButtonElement>('leave-credit-view-records', row);
  button.focus();
  await press(button);
  await waitFor(() => expect(panel()).toBeVisible());
  return button;
}
/** The form with one rest day, 08:00 to 17:00 entered, and the panel open on what attendance answers. */
async function openOn(records: AttendanceRecordsView, times: [string, string] = ['08:00', '17:00']) {
  const view = mountGrantRows({ facts: dayFacts('rest_day', records.clockIn, records.clockOut), records: () => records });
  await enterDate(REST_DATE);
  await waitFor(() => expect(at('leave-credit-claim-start')).toBeEnabled());
  await enterTimes(...times);
  await openPanel();
  await waitFor(() => expect(state()).not.toHaveTextContent(view.page.records.loading));
  return view;
}

describe('one day', () => {
  it('says whose it is and which date, shows each record with its place, and beside the times entered', async () => {
    const { page, copy } = await openOn(recordsOf({
      records: [clock('in', '08:00:00'), clock('out', '12:00:00'), clock('in', '13:00:00', 'Fictional Site B'), clock('out', '17:00:00', null)],
      kind: 'holiday',
      shiftCode: 'N1',
      shiftName: 'Fictional Night',
      shiftStart: '22:00:00',
      shiftEnd: '06:00:00',
      approvedOtPlan: { start: '18:00:00', end: '20:30:00', minutes: 150 },
    }));
    expect(panel()).toHaveAccessibleName(page.records.title);
    expect(within(panel()).getByTestId('attendance-records-employee')).toHaveTextContent(`${EMPLOYEES[0].name}${EMPLOYEES[0].code} · ${EMPLOYEES[0].company}`);
    expect(within(panel()).getByRole('heading', { name: 'Sun 09-Aug-2026' })).toBeVisible();
    expect(state()).toHaveTextContent('Attendance: clocked in 08:00, clocked out 17:00.');
    expect(lines()).toEqual([['08:00', '12:00', 'Fictional Site A'], ['13:00', '17:00', 'Fictional Site B']]);
    expect(comparison()).toEqual([['08:00', '17:00'], ['08:00', '17:00']]);
    const shift = within(panel()).getByTestId('attendance-records-shift');
    for (const text of [copy.dayKind.holiday, 'N1 · Fictional Night · 22:00 – 06:00', '18:00 – 20:30']) expect(shift).toHaveTextContent(text);
    // The bars are a picture of the figures above them.
    expect(within(panel()).getByTestId('attendance-records-bars')).toHaveAttribute('aria-hidden', 'true');
  });

  it('no records, in words, and the times entered are still there to compare', async () => {
    const { page } = await openOn(recordsOf({ recordPresent: false, clockIn: null, clockOut: null, records: [] }));
    expect(within(panel()).getByTestId('attendance-records-none')).toHaveTextContent('No attendance records found for this employee and date.');
    expect(lines()).toEqual([]);
    expect(comparison()).toEqual([['08:00', '17:00'], ['—', '—']]);
    const shift = within(panel()).getByTestId('attendance-records-shift');
    expect(shift).toHaveTextContent(page.records.noShift);
    expect(shift).toHaveTextContent(`${page.records.plan}${page.records.noPlan}`);
  });

  it('times without single records behind them are shown as one line, and it says so', async () => {
    const { page } = await openOn(recordsOf({ records: [] }));
    expect(lines()).toEqual([['08:00', '17:00', page.records.noPlace]]);
    expect(within(panel()).getByTestId('attendance-records-times-only')).toHaveTextContent(page.records.timesOnly);
  });

  it('a clock-out after midnight is marked as the next day, everywhere it shows', async () => {
    const { page } = await openOn(recordsOf({ clockIn: '21:55:00', clockOut: '06:05:00', records: [clock('in', '21:55:00'), clock('out', '06:05:00', 'Fictional Site A', true)] }), ['22:00', '06:00']);
    expect(state()).toHaveTextContent('clocked in 21:55, clocked out 06:05 next day');
    expect(lines()).toEqual([['21:55', '06:05 next day', 'Fictional Site A']]);
    expect(comparison()).toEqual([['22:00', '06:00 next day'], ['21:55', '06:05 next day']]);
    expect(within(panel()).getByTestId('attendance-records-next-day')).toHaveTextContent(page.records.nextDayNote);
  });

  it('says it when a clock-out is missing, and HR can still add the credit', async () => {
    const { page } = await openOn(recordsOf({ clockIn: '08:54:00', clockOut: null, records: [clock('in', '08:54:00')] }));
    expect(state()).toHaveTextContent(`${plain(page.noClockOut).replace('{clockIn}', '08:54')} ${page.records.stillAdd}`);
    expect(lines()).toEqual([['08:54', page.records.noClockOut, 'Fictional Site A']]);
  });

  it('says it when the end entered is later than the clock-out, and shows an odd record on a line of its own', async () => {
    const { page } = await openOn(recordsOf({ clockOut: '16:20:00', records: [clock('in', '08:00:00'), clock('in', '08:02:00'), clock('out', '16:20:00')] }));
    expect(state()).toHaveTextContent(plain(page.pastClockOut).replace('{end}', '17:00').replace('{clockOut}', '16:20'));
    expect(lines()).toEqual([['08:00', page.records.noClockOut, 'Fictional Site A'], ['08:02', '16:20', 'Fictional Site A']]);
  });

  it('opens that day of that person in Attendance in a new tab, and changes nothing itself', async () => {
    const { page } = await openOn(recordsOf());
    const link = within(panel()).getByRole('link', { name: page.records.openDay });
    expect(link).toHaveAttribute('href', `/attendance/individual/${REST_DATE}?emp=${EMPLOYEES[0].id}`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(panel()).toHaveTextContent(page.records.reference);
    expect(panel().querySelectorAll('input, textarea, select, form')).toHaveLength(0);
  });
});

describe('a failed read', () => {
  it('is never shown as no records, can be tried again, and never stops the credit', async () => {
    let down = true;
    const { page, records } = mountGrantRows({ facts: dayFacts('rest_day', '08:00:00', '17:00:00'), records: () => { if (down) throw new Error('network'); return recordsOf(); } });
    await enterDate(REST_DATE);
    await waitFor(() => expect(at('leave-credit-claim-start')).toBeEnabled());
    await enterTimes('08:00', '17:00');
    await openPanel();
    const failed = await within(panel()).findByTestId('attendance-records-failed');
    expect(failed).toHaveTextContent(page.records.failed);
    expect(failed).toHaveTextContent(`${page.records.stillAdd} ${page.records.failedBody}`);
    expect(within(panel()).queryByTestId('attendance-records-none')).toBeNull();
    expect(lines()).toEqual([]);
    down = false;
    const retry = within(panel()).getByTestId('attendance-records-retry');
    retry.focus();
    await press(retry);
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(records).toHaveBeenCalledTimes(2);
    // The button is gone; the keyboard is on the day it asked for.
    expect(within(panel()).getByRole('heading', { name: 'Sun 09-Aug-2026' })).toHaveFocus();
    await waitFor(() => expect(submitButton()).toBeEnabled());
  });
});

describe('more than one date', () => {
  const twoDates = async (records: (date: string) => AttendanceRecordsView | Promise<AttendanceRecordsView>) => {
    const view = mountGrantRows({ records });
    await enterDate(REST_DATE);
    await press(at('leave-credit-add-row'));
    await enterDate(WORK_DATE, 1);
    await waitFor(() => expect(at('leave-credit-claim-start', 1)).toBeEnabled());
    return view;
  };
  const dateButtons = () => within(panel()).getAllByTestId('attendance-records-date');

  it('lists every date in the form, once each, and one press shows another', async () => {
    const { page, copy, records } = await twoDates((date) => recordsOf(date === REST_DATE ? {} : { clockIn: '08:52:00', clockOut: '22:15:00', records: [clock('in', '08:52:00'), clock('out', '22:15:00')], kind: 'workday' }));
    await press(at('leave-credit-add-row'));
    await enterDate(WORK_DATE, 2);
    await press(at('leave-credit-add-row')); // an empty one is not a date
    await openPanel();
    expect(dateButtons().map((button) => button.textContent)).toEqual([`Sun 09-Aug-2026${copy.dayKind.restDay} · ${page.records.showing}`, `Wed 05-Aug-2026${copy.dayKind.workday}`]);
    expect(dateButtons().map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    await press(dateButtons()[1]);
    await waitFor(() => expect(lines()).toEqual([['08:52', '22:15', 'Fictional Site A']]));
    expect(within(panel()).getByTestId('attendance-records-day')).toHaveAttribute('data-date', WORK_DATE);
    // A date already read is not asked for again while the panel is open.
    await press(dateButtons()[0]);
    await waitFor(() => expect(lines()).toEqual([['08:00', '17:00', 'Fictional Site A']]));
    expect(records.mock.calls.map(([date]) => date)).toEqual([REST_DATE, WORK_DATE]);
  });

  it('a late answer never shows under another date', async () => {
    const waiting = new Map<string, (value: AttendanceRecordsView) => void>();
    const { page } = await twoDates((date) => new Promise((resolve) => waiting.set(date, resolve)));
    await openPanel();
    await waitFor(() => expect(waiting.has(REST_DATE)).toBe(true));
    await press(dateButtons()[1]);
    await act(async () => waiting.get(REST_DATE)!(recordsOf({ clockIn: '01:11:00', records: [clock('in', '01:11:00')] })));
    expect(within(panel()).getByTestId('attendance-records-day')).toHaveAttribute('data-date', WORK_DATE);
    expect(state()).toHaveTextContent(page.records.loading);
    expect(panel()).not.toHaveTextContent('01:11');
    await waitFor(() => expect(waiting.has(WORK_DATE)).toBe(true));
    await act(async () => waiting.get(WORK_DATE)!(recordsOf({ clockIn: '02:22:00', records: [clock('in', '02:22:00')] })));
    await waitFor(() => expect(panel()).toHaveTextContent('02:22'));
    expect(panel()).not.toHaveTextContent('01:11');
    await press(dateButtons()[0]);
    await waitFor(() => expect(panel()).toHaveTextContent('01:11'));
  });
});

describe('closing', () => {
  it.each(['Escape', 'the close button'])('with %s keeps everything typed and gives the keyboard back', async (how) => {
    mountGrantRows({ reason: 'Fictional stock take' });
    await enterDate(REST_DATE);
    await waitFor(() => expect(at('leave-credit-claim-start')).toBeEnabled());
    await enterTimes('08:00', '17:00');
    const opener = await openPanel();
    if (how === 'Escape') await act(async () => void fireEvent.keyDown(panel(), { key: 'Escape' }));
    else await press(within(panel()).getByRole('button', { name: CATALOGUES.en.components.drawer.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect([posted('workedDate'), posted('claimStart'), posted('claimEnd')]).toEqual([[REST_DATE], ['08:00'], ['17:00']]);
    expect(dateInput().value).toBe(REST_DATE);
    expect(document.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')!.value).toBe('Fictional stock take');
    await waitFor(() => expect(opener).toHaveFocus());
  });
});

it.each(LOCALES)('%s: every sentence of the panel is in that language', async (locale) => {
  const { page } = mountGrantRows({ locale, records: () => recordsOf({ clockIn: '21:55:00', clockOut: '06:05:00', records: [] }) });
  await enterDate(REST_DATE);
  await openPanel();
  await waitFor(() => expect(within(panel()).getByTestId('attendance-records-times-only')).toHaveTextContent(page.records.timesOnly));
  for (const text of [page.records.compare, page.records.records, page.records.shift, page.records.reference, page.records.openDay]) expect(panel()).toHaveTextContent(text);
  expect(document.body.textContent).not.toMatch(/MISSING_MESSAGE|admin\.leaveCredit\.|replacementRequest\./);
});
