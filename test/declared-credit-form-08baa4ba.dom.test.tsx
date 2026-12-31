/**
 * Board 08baa4ba — Add Replacement Credit where HR enters the credited days: what the page shows, what it waits for and what it
 * posts. What the save does is in declared-credit-08baa4ba.test.ts; that nothing moves is in declared-credit-page-08baa4ba.browser.test.tsx.
 *
 * What is pinned: nothing but HR's own typing changes the days; attendance that is absent, late or cannot be read stops nothing and
 * each is said in its own words; the times are text; and without `daysByHr` the page is today's. Fictional people and dates.
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const { router } = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/leave-credit/new', useSearchParams: () => new URLSearchParams() }));

import { CATALOGUES, CONTEXT, EMPLOYEES, LOCALES, OFF_DATE, REST_DATE, TODAY, WORK_DATE, at, byWeekday, dateInput, enterDate, enterReason, mountGrantPage, pickEmployee, posted, reads, rosterDay, submitButton, type, type Locale } from './helpers/replacement-credit-grant';
import { formatDmy } from '../lib/date-display';
import { LeaveCreditGrantForm, type LeaveCreditGrantActions, type LeaveCreditGrantContextView } from '../components/leave/leave-credit-grant-form';
import { ReplacementCreditDetailsButton } from '../components/leave/replacement-credit-details';
import { ReplacementLeavePanel, type ReplacementCreditRow } from '../components/leave/ReplacementLeavePanel';
import type { ReplacementCreditDetails } from '../core/replacement-credit-details';
import { creditedDaysFrom, type CreditDateView, type LeaveCreditGrantDayView } from '../lib/leave-credit-grant';

afterEach(() => {
  cleanup();
  for (const mock of Object.values(router)) mock.mockClear();
});

const texts = (locale: Locale) => CATALOGUES[locale].admin.leaveCredit;
const en = texts('en');
const wrap = (locale: Locale, children: ReactNode) => render(<NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>{children}</NextIntlClientProvider>);
/** What attendance holds for one date, when it could be read. */
const held = (workedDate: string, clockIn: string | null, clockOut: string | null, over: Partial<Extract<CreditDateView, { read: true }>> = {}): CreditDateView => ({ workedDate, read: true, clockIn, clockOut, overtime: 'none', overtimeClaimed: false, ...over });
const FULL = (date: string) => held(date, '08:00:00', '17:00:00');

function mount({ locale = 'en', dates = (asked: string[]) => asked.map(FULL), context = {}, day, save }: {
  locale?: Locale;
  dates?: (asked: string[]) => CreditDateView[] | Promise<CreditDateView[]>;
  context?: Partial<LeaveCreditGrantContextView>;
  day?: (date: string) => LeaveCreditGrantDayView | Promise<LeaveCreditGrantDayView>;
  save?: LeaveCreditGrantActions['save'];
} = {}) {
  const read = reads({ day });
  const datesAction = vi.fn(async (asked: string[], _employmentId: string) => dates(asked));
  const saved = vi.fn<LeaveCreditGrantActions['save']>(save ?? (async () => ({ navigate: '/admin/leave-config/leave-credit?granted=1' })));
  const view = wrap(locale, (
    <LeaveCreditGrantForm employees={EMPLOYEES} today={TODAY} replacementType={{ id: 'rl', name: 'Replacement Leave' }} daysByHr={{ datesAction }}
      actions={{ save: saved, context: async () => ({ ...CONTEXT, ...context }), ...read }} />
  ));
  return { ...view, ...read, datesAction, save: saved };
}
const days = (row = 0) => at<HTMLInputElement>('leave-credit-days', row);
const notes = (row = 0) => at('leave-credit-row-notes', row);
const attendance = (state: string, row = 0) => waitFor(() => expect(notes(row).dataset.attendance).toBe(state));
const press = (element: Element) => act(async () => void fireEvent.click(element));
const leaveField = (element: Element) => act(async () => void fireEvent.blur(element));
async function enter(row: number, date: string, credited: string, state = 'known') {
  if (row > 0) await press(at('leave-credit-add-row'));
  await enterDate(date, row);
  await attendance(state, row);
  await type(days(row), credited);
}
const ready = () => waitFor(() => expect(submitButton()).toBeEnabled());

describe('the days are only what HR types', () => {
  it('nothing fills them in or changes them, whatever attendance or the roster says', async () => {
    const { datesAction, dayFacts, claimReview } = mount();
    await pickEmployee();
    await enterDate(REST_DATE);
    await attendance('known');
    expect(days()).toHaveValue('');
    await type(days(), '1.5');
    for (const date of [OFF_DATE, WORK_DATE, REST_DATE]) {
      await enterDate(date);
      await attendance('known');
      expect(days(), date).toHaveValue('1.5');
    }
    // The reads the times form makes are not made here.
    expect([dayFacts.mock.calls.length, claimReview.mock.calls.length]).toEqual([0, 0]);
    expect(datesAction).toHaveBeenCalledTimes(3);
    expect(document.querySelectorAll('input[type="time"]')).toHaveLength(0);
  });

  it('start and end are text from attendance, and "-" when there is none', async () => {
    mount({ dates: (asked) => asked.map((date) => (date === REST_DATE ? held(date, '21:55:00', '06:05:00') : date === OFF_DATE ? held(date, '08:00:00', null) : held(date, null, null))) });
    await pickEmployee();
    const times = (row: number) => ['start', 'end'].map((end) => at(`leave-credit-attendance-${end}`, row).textContent);
    expect(times(0)).toEqual(['-', '-']);
    await enter(0, REST_DATE, '1');
    await enter(1, OFF_DATE, '1');
    await enter(2, WORK_DATE, '1');
    expect(times(0)).toEqual(['21:55', en.page.nextDay.replace('{time}', '06:05')]);
    expect(times(1)).toEqual(['08:00', '-']);
    expect(times(2)).toEqual(['-', '-']);
    // The date and the days are the only fields.
    expect(at('leave-credit-row').querySelectorAll('input:not([type="hidden"])')).toHaveLength(2);
    await enterReason('Fictional stock take');
    await ready();
  });

  it('headings and total read as in the approved picture, and the total follows add, edit and remove', async () => {
    mount();
    expect([...at('leave-credit-table').querySelectorAll('th')].map((th) => th.textContent)).toEqual([
      'Date Worked*', 'Day Type', 'Start TimeFrom attendance', 'End TimeFrom attendance', 'Credited Days*You enter this', 'Remove',
    ]);
    const total = () => at('leave-credit-total').textContent;
    expect(total()).toBe('0.0 days for 0 dates');
    await pickEmployee();
    await enter(0, REST_DATE, '1');
    expect(total()).toBe('1.0 days for 1 date');
    await enter(1, OFF_DATE, '1.5');
    await enter(2, WORK_DATE, '0.5');
    expect(total()).toBe('3.0 days for 3 dates');
    await type(days(1), '2');
    expect(total()).toBe('3.5 days for 3 dates');
    await press(at('leave-credit-remove-row', 0));
    expect(total()).toBe('2.5 days for 2 dates');
    expect([posted('workedDate'), posted('creditedDays')]).toEqual([[OFF_DATE, WORK_DATE], ['2', '0.5']]);
    // A number that cannot be used counts for nothing, and is not turned into one that can.
    await type(days(0), '0.3');
    expect(total()).toBe('0.5 days for 1 date');
    expect(days(0)).toHaveValue('0.3');
  });

  it('posts what was typed, one value per date', async () => {
    const { save } = mount();
    await pickEmployee();
    await enter(0, REST_DATE, ' 1.50 ');
    await enter(1, WORK_DATE, '.5');
    await enterReason('Fictional stock take');
    await ready();
    await press(submitButton());
    const form = save.mock.calls[0][0];
    expect(Object.fromEntries([...new Set(form.keys())].map((name) => [name, form.getAll(name)]))).toEqual({
      employmentId: ['emp-1'],
      workedDate: [REST_DATE, WORK_DATE],
      dayType: ['rest_day', 'workday'],
      creditedDays: [' 1.50 ', '.5'],
      reason: ['Fictional stock take'],
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/admin/leave-config/leave-credit?granted=1'));
  });
});

describe('attendance stops nothing', () => {
  it('none on record: the blue note, and the credit can be added', async () => {
    mount({ dates: (asked) => asked.map((date) => held(date, null, null)) });
    await pickEmployee();
    await enter(0, REST_DATE, '1');
    expect(at('leave-credit-no-attendance')).toHaveTextContent('No attendance records found for this date. You can manually enter the credited days.');
    expect(screen.queryByTestId('leave-credit-row-check')).toBeNull();
    await enterReason('Fictional stock take');
    await ready();
  });

  it('one clock time missing is said, not refused', async () => {
    mount({ dates: (asked) => asked.map((date) => (date === REST_DATE ? held(date, null, '17:00:00') : held(date, '08:00:00', null))) });
    await pickEmployee();
    await enter(0, REST_DATE, '1');
    await enter(1, OFF_DATE, '1');
    expect(notes(0)).toHaveTextContent(en.declared.noClockIn);
    expect(notes(1)).toHaveTextContent(en.declared.noClockOut);
    expect(screen.queryByTestId('leave-credit-no-attendance')).toBeNull();
    await enterReason('Fictional stock take');
    await ready();
  });

  it('⚠️ a failed read is never called "no attendance", and Try again reads it', async () => {
    let fails = true;
    const { datesAction } = mount({ dates: (asked) => { if (fails) throw new Error('network'); return asked.map(FULL); } });
    await pickEmployee();
    await enter(0, REST_DATE, '1', 'unavailable');
    expect(at('leave-credit-attendance-failed')).toHaveTextContent(en.declared.notLoaded);
    expect(notes()).not.toHaveTextContent(en.declared.noRecords);
    await enterReason('Fictional stock take');
    await ready();
    fails = false;
    at('leave-credit-attendance-retry').focus();
    await press(at('leave-credit-attendance-retry'));
    await attendance('known');
    expect(at('leave-credit-attendance-start')).toHaveTextContent('08:00');
    expect(at('leave-credit-view-records'), 'the focus is not lost with the button').toHaveFocus();
    expect(datesAction).toHaveBeenCalledTimes(2);
    expect(days()).toHaveValue('1');
  });

  it('one date that could not be read among others is the only one said so', async () => {
    mount({ dates: (asked) => asked.map((date): CreditDateView => (date === OFF_DATE ? { workedDate: date, read: false } : FULL(date))) });
    await pickEmployee();
    await enter(0, REST_DATE, '1');
    await enter(1, OFF_DATE, '1', 'unavailable');
    expect(screen.getAllByTestId('leave-credit-attendance-failed')).toHaveLength(1);
    expect(within(notes(0)).queryByTestId('leave-credit-attendance-failed')).toBeNull();
  });

  it('a read still under way: the credit is added without waiting for it', async () => {
    const { save } = mount({ dates: () => new Promise(() => {}) });
    await pickEmployee();
    await enter(0, REST_DATE, '1', 'checking');
    expect(at('leave-credit-attendance-checking')).toHaveTextContent(en.declared.checking);
    expect(at('leave-credit-attendance-start')).toHaveTextContent('…');
    expect(notes()).not.toHaveTextContent(en.declared.noRecords);
    await enterReason('Fictional stock take');
    await ready();
    await press(submitButton());
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('all dates are asked about in one question, and what is known stays while a new date is read', async () => {
    let release!: () => void;
    let slow: Promise<void> | null = null;
    const { datesAction } = mount({ dates: async (asked) => { await slow; return asked.map(FULL); } });
    await pickEmployee();
    await enter(0, REST_DATE, '1');
    slow = new Promise((done) => { release = done; });
    await enter(1, OFF_DATE, '1', 'checking');
    expect(notes(0).dataset.attendance).toBe('known');
    expect(at('leave-credit-attendance-start', 0)).toHaveTextContent('08:00');
    await act(async () => release());
    await attendance('known', 1);
    expect(datesAction.mock.calls.map(([asked, who]) => [asked, who])).toEqual([[[REST_DATE], 'emp-1'], [[REST_DATE, OFF_DATE], 'emp-1']]);
  });
});

describe('what HR should look at, and what stops the button', () => {
  it('more than one day and overtime are one yellow note with the approved sentences', async () => {
    mount({ dates: (asked) => asked.map((date) => held(date, '08:00:00', '19:00:00', { overtime: 'recorded' })) });
    await pickEmployee();
    await enter(0, REST_DATE, '1');
    expect(at('leave-credit-row-check').textContent).toBe('Overtime is recorded for this date; this credit takes the place of that overtime pay.');
    await type(days(), '1.5');
    expect(at('leave-credit-row-check').textContent).toBe(
      'More than 1 day for one date. Check that 1.5 is what you mean. Overtime is recorded for this date; this credit takes the place of that overtime pay.',
    );
    await enterReason('Fictional stock take');
    await ready();
  });

  it('overtime not worked out is said; overtime reserved for pay stops the date', async () => {
    mount({ dates: (asked) => asked.map((date) => held(date, '08:00:00', '19:00:00', date === REST_DATE ? { overtime: 'unknown' } : { overtime: 'recorded', overtimeClaimed: true })) });
    await pickEmployee();
    await enterReason('Fictional stock take');
    await enter(0, REST_DATE, '1');
    expect(at('leave-credit-row-check')).toHaveTextContent(en.declared.overtimeUnknown);
    await ready();
    await enter(1, OFF_DATE, '1');
    expect(within(notes(1)).getByTestId('leave-credit-row-error')).toHaveTextContent(en.declared.overtimeClaimed);
    expect(submitButton()).toBeDisabled();
    expect(at('leave-credit-why')).toHaveTextContent(en.page.fixRows);
  });

  it.each(['0', '-1', '0.3', '31.5', 'one'])('%j is refused beside the field once it is left', async (typed) => {
    mount();
    await pickEmployee();
    await enterReason('Fictional stock take');
    await enter(0, REST_DATE, typed);
    // Not while it is still being typed.
    expect(screen.queryByTestId('leave-credit-row-error')).toBeNull();
    expect(submitButton()).toBeDisabled();
    await leaveField(days());
    expect(at('leave-credit-row-error')).toHaveTextContent(en.declared.invalidDays);
    expect(days()).toHaveAttribute('aria-invalid', 'true');
    expect(days()).toHaveValue(typed);
    await type(days(), '1');
    expect(screen.queryByTestId('leave-credit-row-error')).toBeNull();
    await ready();
  });

  it('a date credited already, a date twice, and a working day at a company that credits none', async () => {
    mount({ context: { ordinaryDayAllowed: false }, day: (date) => rosterDay(byWeekday(date), { alreadyCredited: date === REST_DATE }) });
    await pickEmployee();
    await enterReason('Fictional stock take');
    await enter(0, REST_DATE, '1');
    await enter(1, WORK_DATE, '1');
    await enter(2, OFF_DATE, '1');
    await enter(3, OFF_DATE, '1');
    const said = [0, 1, 2, 3].map((row) => within(notes(row)).getAllByTestId('leave-credit-row-error').map((p) => p.textContent));
    expect(said).toEqual([[en.add.alreadyCredited], [CATALOGUES.en.replacementRequest.table.windowNotClaimed], [en.page.duplicateDate], [en.page.duplicateDate]]);
    expect(submitButton()).toBeDisabled();
  });

  it('the button says what it waits for, in turn', async () => {
    mount();
    const why = () => at('leave-credit-why').textContent;
    expect(why()).toBe(en.add.pickEmployeeFirst);
    expect(days()).toBeDisabled();
    await pickEmployee();
    expect(why()).toBe(en.declared.needDates);
    await enterDate(REST_DATE);
    await attendance('known');
    expect(why()).toBe(en.declared.needDates);
    await type(days(), '1');
    await waitFor(() => expect(why()).toBe(CATALOGUES.en.replacementRequest.table.reasonRequired));
    await enterReason('Fictional stock take');
    await ready();
    expect(why()).toBe('');
  });

  it('a refused save keeps everything typed and reads the dates again', async () => {
    const { datesAction } = mount({ save: async () => ({ error: 'Refused for a fictional reason.' }) });
    await pickEmployee();
    await enter(0, REST_DATE, '1.5');
    await enterReason('Fictional stock take');
    await ready();
    await press(submitButton());
    expect(await screen.findByTestId('leave-credit-refused')).toHaveTextContent('Refused for a fictional reason.');
    expect([dateInput().value, days().value]).toEqual([REST_DATE, '1.5']);
    await waitFor(() => expect(datesAction).toHaveBeenCalledTimes(2));
  });
});

describe('the rest of the page', () => {
  it('View records opens the day without anything to compare it with', async () => {
    mount();
    await pickEmployee();
    await enter(0, REST_DATE, '1.5');
    await press(at('leave-credit-view-records'));
    const panel = await screen.findByRole('dialog');
    await waitFor(() => expect(within(panel).getAllByTestId('attendance-records-line')).toHaveLength(1));
    expect(panel).not.toHaveTextContent(en.page.records.entered);
    expect(panel).not.toHaveTextContent(en.page.records.barEntered);
  });

  it.each(LOCALES)('%s: every control is named after its date, and no text is missing', async (locale) => {
    const problems = vi.spyOn(console, 'error');
    mount({ locale, dates: (asked) => asked.map((date) => held(date, null, null)) });
    await pickEmployee();
    await enter(0, REST_DATE, '1.5');
    for (const id of ['leave-credit-date', 'leave-credit-days', 'leave-credit-view-records', 'leave-credit-remove-row']) expect(at(id).getAttribute('aria-label'), id).toContain(formatDmy(REST_DATE));
    expect(at('leave-credit-no-attendance')).toHaveTextContent(texts(locale).declared.noRecords);
    expect(document.body.textContent).not.toContain('admin.leaveCredit');
    expect(problems.mock.calls.filter(([first]) => String(first).includes('MISSING_MESSAGE') || String(first).includes('FORMATTING_ERROR'))).toEqual([]);
    problems.mockRestore();
  });

  it('without `daysByHr` the page is today’s: times, and no credited days to type', async () => {
    mountGrantPage();
    await pickEmployee();
    expect(screen.queryByTestId('leave-credit-days')).toBeNull();
    expect(screen.getAllByTestId('leave-credit-claim-start')).toHaveLength(1);
    expect(posted('creditedDays')).toEqual([]);
  });
});

describe('what may be typed', () => {
  it('half days from 0.5 to 31, and nothing else', () => {
    expect(['0.5', '1', '1.0', '1.50', ' 2 ', '.5', '30.5', '31'].map(creditedDaysFrom)).toEqual([0.5, 1, 1, 1.5, 2, 0.5, 30.5, 31]);
    for (const wrong of ['', ' ', '0', '0.0', '-1', '+1', '0.3', '0.25', '1.75', '31.5', '32', '1e1', '0x1', '1,5', '1 5', 'one', 'NaN', 'Infinity', '٢', 1, null, undefined, ['1']]) expect(creditedDaysFrom(wrong), JSON.stringify(wrong)).toBeNull();
  });
});

describe('where the credit is shown', () => {
  const credit = (over: Partial<ReplacementCreditRow>): ReplacementCreditRow => ({
    id: 'c1', workedDate: REST_DATE, expiresOn: '2026-11-07', daysCredited: 1.5, daysTaken: 0, status: 'active', remaining: 1.5, requestedOn: null, approvedOn: '2026-08-10T02:00:00.000Z', otMinutes: 720, ...over,
  });
  const panel = (rows: ReplacementCreditRow[], leaveUnit: 'day' | 'hour') =>
    wrap('en', <ReplacementLeavePanel leaveTypeName="Replacement Leave" visual={{ color: null, icon: null, code: 'REPLACEMENT' }} asOf={TODAY} available={3}
      data={{ rows, leaveUnit, explanations: {}, pendingDays: 0 }} open onOpenChange={() => {}} />);

  it.each([['day', '0.50', 'unitDay'], ['hour', '4.00', 'unitHour']] as const)('My Leave in %ss: a credit HR entered is in days and says so, others as before', (unit, amount, unitWord) => {
    const words = CATALOGUES.en.leave.breakdown.replacement;
    panel([credit({ enteredByHr: true }), credit({ id: 'c2', workedDate: OFF_DATE, otMinutes: 240, daysCredited: 0.5, remaining: 0.5 })], unit);
    const declared = screen.getByText(words.enteredByHr).closest('tr')!;
    const [timed, ...more] = screen.getAllByRole('row').slice(1).filter((row) => row !== declared);
    expect(more).toEqual([]);
    expect(declared).toHaveTextContent(`1.50${words.unitDay}${words.enteredByHr}`);
    expect(declared).not.toHaveTextContent('12.00');
    expect(timed).toHaveTextContent(`${amount}${words[unitWord]}`);
    expect(timed).not.toHaveTextContent(words.enteredByHr);
  });

  it('Details: "Entered by HR", and no counted hours', async () => {
    const value: ReplacementCreditDetails = {
      accrualId: 'c1', employeeName: 'Fictional Worker', employeeCode: 'EMP-0001', workedDate: REST_DATE, workedDayKind: 'rest_day', countedMinutes: null, daysCredited: 1.5,
      rule: { kind: 'entered', declared: true }, source: 'hr_manual_grant', grantedBy: 'Fictional HR', grantedOn: '2026-08-10', expiresOn: '2026-11-07', expiry: null, request: null,
      attendanceChecked: false, hrReason: 'Fictional stock take', hrRemarks: null,
    };
    wrap('en', <ReplacementCreditDetailsButton accrualId="c1" read={async () => ({ ok: true, value })} />);
    await press(screen.getByTestId('replacement-credit-details'));
    const shown = await screen.findByTestId('replacement-credit-details-panel');
    expect(shown).toHaveTextContent(en.details.ruleEntered);
    expect(shown).toHaveTextContent(en.details.attendanceUnchecked);
    expect(shown).not.toHaveTextContent(en.details.countedHours);
  });
});
