/**
 * Board 29246f3d (revision 2, Point 2) — the request form shows attendance's times and offers nothing to type them into.
 * The window under test is worked out by the same function the server sends it from (`attendanceClaimWindow`); what the
 * server then stores, whatever is posted, is test/replacement-credit-attendance-times-29246f3d.test.ts.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi as mocks } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveCreditRequestTable, type LeaveCreditDayFacts, type LeaveCreditHrMode } from '../components/leave/leave-credit-request-table';
import { attendanceClaimWindow } from '../lib/extended-hours';

const CATALOGUES = { en, ms, ta, th, vi, zh };
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const TIERS = { extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 };
const facts = (kind: LeaveCreditDayFacts['kind'], actualClockIn: string | null, actualClockOut: string | null, over: Partial<LeaveCreditDayFacts> = {}): LeaveCreditDayFacts => ({
  kind, actualClockIn, actualClockOut, attendanceRecordPresent: actualClockIn !== null || actualClockOut !== null, measuredExtendedMinutes: 0, approvedOtPlan: null,
  shiftStart: kind === 'workday' ? '09:00:00' : null, shiftEnd: kind === 'workday' ? '18:00:00' : null, ...over,
});
const HR: LeaveCreditHrMode = {
  employmentId: 'picked-employee', help: 'Fixture help', submitLabel: 'Fixture add', consentLabel: 'Fixture consent', pickEmployeeFirst: 'Fixture pick',
  alreadyCredited: 'Fixture credited', overtimeNote: () => 'Fixture overtime', blocked: false,
};
const DATE = '2026-09-16', OTHER_DATE = '2026-09-13';

function mount(day: LeaveCreditDayFacts | ((date: string) => LeaveCreditDayFacts), opts: { locale?: Locale; hr?: boolean } = {}) {
  const locale = opts.locale ?? 'en';
  const review = mocks.fn(async () => ({ basis: 'legacy' as const }));
  const view = render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
      <LeaveCreditRequestTable replacementType={{ id: 'replacement', name: 'Replacement' }} submitAction={async () => {}} today="2026-09-24"
        dayFactsAction={async (date: string) => {
          const found = typeof day === 'function' ? day(date) : day;
          return opts.hr ? found : { ...found, claim: attendanceClaimWindow(found) };
        }}
        claimReviewAction={review} tiers={TIERS} ordinaryDayAllowed hr={opts.hr ? HR : undefined} />
    </NextIntlClientProvider>,
  );
  fireEvent.change(view.container.querySelector('textarea')!, { target: { value: 'Covered the stock take' } });
  return { ...view, review, copy: CATALOGUES[locale].replacementRequest };
}
const setDate = (container: HTMLElement, value: string, n = 0) => fireEvent.change(container.querySelectorAll('input[type="date"]')[n], { target: { value } });
const cell = (which: 'start' | 'end') => screen.getByTestId(`leave-credit-claim-${which}`);
const time = (which: 'start' | 'end') => cell(which).querySelector('span')?.textContent;
const posted = (container: HTMLElement, name: string) => [...container.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].map((i) => i.value);
const submit = () => screen.getByTestId('leave-credit-submit') as HTMLButtonElement;
const minutes = () => screen.getByTestId('leave-credit-eligible-minutes').textContent?.trim();
afterEach(cleanup);

describe('the employee’s two time cells', () => {
  it.each([
    ['a rest day: clock-in to clock-out', facts('rest_day', '08:10:00', '17:20:00'), ['08:10', '17:20', '9h10m', '1.00'], 'From your attendance record'],
    ['a public holiday: the same', facts('holiday', '10:00:00', '14:30:00'), ['10:00', '14:30', '4h30m', '0.50'], 'From your attendance record'],
    ['a working day: shift end to clock-out', facts('workday', '08:52:00', '22:15:00'), ['18:00', '22:15', '4h15m', '0.50'], 'Scheduled shift end'],
    ['a working day past midnight', facts('workday', '08:52:00', '02:00:00'), ['18:00', '02:00', '8h', '1.00'], 'Scheduled shift end'],
    ['someone who arrived after the shift ended', facts('workday', '19:00:00', '23:00:00'), ['19:00', '23:00', '4h', '0.50'], 'From your attendance record'],
  ] as const)('%s', async (_name, day, [start, end, counted, credit], startSource) => {
    const { container, review } = mount(day);
    // Nothing is claimed about a date nobody has picked.
    expect(screen.queryByTestId('leave-credit-claim-start')).toBeNull();
    setDate(container, DATE);
    await waitFor(() => expect(submit()).not.toBeDisabled());
    expect([time('start'), time('end'), minutes()]).toEqual([start, end, counted]);
    expect(screen.getByTestId('leave-credit-row-credit')).toHaveTextContent(credit);
    expect(cell('start')).toHaveTextContent(startSource);
    expect(cell('end')).toHaveTextContent('From your attendance record');
    // No typing path: the date and the reason are all there is to fill in.
    expect(container.querySelectorAll('input[type="time"]')).toHaveLength(0);
    for (const which of ['start', 'end'] as const) expect(cell(which).querySelectorAll('input, select, textarea, button, [contenteditable="true"]')).toHaveLength(0);
    expect([posted(container, 'claimStart'), posted(container, 'claimEnd')]).toEqual([[start], [end]]);
    // The review is asked for by date; the browser has no times of its own to send with it.
    expect(review).toHaveBeenCalledWith(DATE, '', '', undefined);
  });

  it('follow the date when it changes, and post nothing in between', async () => {
    const { container } = mount((date) => (date === DATE ? facts('rest_day', '08:00:00', '17:00:00') : facts('rest_day', '13:00:00', '18:00:00')));
    setDate(container, DATE);
    await waitFor(() => expect(time('start')).toBe('08:00'));
    setDate(container, OTHER_DATE);
    expect(posted(container, 'claimStart')).toEqual(['']);
    await waitFor(() => expect([time('start'), time('end')]).toEqual(['13:00', '18:00']));
    expect(posted(container, 'claimEnd')).toEqual(['18:00']);
  });

  it('⚠️ leaving before the shift ended is no extra time, not twenty-three hours of it', async () => {
    const { container, copy } = mount(facts('workday', '08:52:00', '17:00:00'));
    setDate(container, DATE);
    await waitFor(() => expect(minutes()).toBe('0m'));
    // The clock-out is shown as it is, although nothing after the shift end is claimed.
    expect([time('start'), time('end')]).toEqual(['18:00', '17:00']);
    expect([posted(container, 'claimStart'), posted(container, 'claimEnd')]).toEqual([['18:00'], ['18:00']]);
    expect(screen.getByTestId('leave-credit-below-threshold')).toBeTruthy();
    expect(screen.queryByTestId('leave-credit-attendance-refusal')).toBeNull();
    expect(screen.queryByText(copy.table.crossesMidnight)).toBeNull();
    expect(submit()).toBeDisabled();
  });
});

describe('D4 · a date attendance cannot answer for is blocked, with the way out', () => {
  it.each([
    ['no attendance record', facts('rest_day', null, null), 'noClocking', ['—', '—']],
    ['no clock-out', facts('rest_day', '08:00:00', null), 'noClocking', ['08:00', '—']],
    ['no clock-in', facts('rest_day', null, '17:00:00'), 'noClocking', ['—', '17:00']],
    ['no scheduled shift end on a working day', facts('workday', '08:00:00', '21:00:00', { shiftStart: null, shiftEnd: null }), 'noShiftEnd', ['08:00', '21:00']],
  ] as const)('%s', async (_name, day, key, cells) => {
    const { container, copy } = mount(day);
    setDate(container, DATE);
    await waitFor(() => expect(screen.getByTestId('leave-credit-attendance-refusal')).toHaveTextContent(copy.table[key]));
    expect([time('start'), time('end')]).toEqual(cells);
    expect(minutes()).toBe('—');
    expect(posted(container, 'claimStart')).toEqual(['']);
    expect(submit()).toBeDisabled();
  });

  it('blocks the request while one of its dates is like that, and frees it when the date is taken out', async () => {
    const { container } = mount((date) => (date === DATE ? facts('rest_day', '08:00:00', '17:00:00') : facts('rest_day', null, null)));
    setDate(container, DATE);
    await waitFor(() => expect(submit()).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('leave-credit-add-row'));
    setDate(container, OTHER_DATE, 1);
    await waitFor(() => expect(screen.getAllByTestId('leave-credit-attendance-refusal')).toHaveLength(1));
    expect(submit()).toBeDisabled();
    fireEvent.click(within(screen.getAllByTestId('leave-credit-row')[1]).getByRole('button', { name: en.replacementRequest.removeRow }));
    await waitFor(() => expect(submit()).not.toBeDisabled());
  });

  it.each(LOCALES)('%s says it in its own words', async (locale) => {
    const { container, copy } = mount(facts('rest_day', '08:00:00', null), { locale });
    setDate(container, DATE);
    await waitFor(() => expect(screen.getByTestId('leave-credit-attendance-refusal')).toHaveTextContent(copy.table.noClocking));
    expect(cell('start')).toHaveTextContent(copy.table.fromAttendance);
    expect(container.textContent).not.toMatch(/MISSING_MESSAGE|replacementRequest\./);
    if (locale !== 'en')
      for (const key of ['noClocking', 'noShiftEnd', 'fromAttendance', 'attendanceIsClaimed'] as const)
        expect(copy.table[key], key).not.toBe(en.replacementRequest.table[key]);
  });
});

describe('D5 · HR’s Add Replacement Credit', () => {
  it('types its two times, with attendance’s beside them', async () => {
    const { container, review } = mount(facts('workday', '08:52:00', '20:05:00'), { hr: true });
    setDate(container, DATE);
    await waitFor(() => expect(screen.getByTestId('leave-credit-recorded-start')).toBeTruthy());
    // The shift end joins once the row has taken the date's kind of day, one render after the times.
    await waitFor(() => { for (const recorded of ['08:52', '18:00']) expect(screen.getByTestId('leave-credit-recorded-start')).toHaveTextContent(recorded); });
    expect(screen.getByTestId('leave-credit-recorded-end')).toHaveTextContent('20:05');
    const inputs = [cell('start'), cell('end')] as HTMLInputElement[];
    expect(inputs.map((input) => [input.type, input.disabled, input.value])).toEqual([['time', false, ''], ['time', false, '']]);
    fireEvent.change(inputs[0], { target: { value: '18:00' } });
    fireEvent.change(inputs[1], { target: { value: '22:00' } });
    await waitFor(() => expect(submit()).not.toBeDisabled());
    expect(posted(container, 'claimEnd')).toEqual(['22:00']);
    await waitFor(() => expect(review).toHaveBeenCalledWith(DATE, '18:00', '22:00', HR.employmentId));
  });

  it('still accepts a date with no clocking at all, which is what HR’s form is for', async () => {
    const { container } = mount(facts('rest_day', null, null), { hr: true });
    setDate(container, DATE);
    await waitFor(() => expect((cell('start') as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(cell('start'), { target: { value: '09:00' } });
    fireEvent.change(cell('end'), { target: { value: '17:00' } });
    await waitFor(() => expect(submit()).not.toBeDisabled());
    expect(screen.queryByTestId('leave-credit-attendance-refusal')).toBeNull();
  });
});
