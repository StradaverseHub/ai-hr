/**
 * Board 3f49a779, stage 1 — Add Replacement Credit is a page: a refusal keeps everything typed, leaving asks first, attendance
 * that cannot be read never stops HR while a real refusal still does, and the credit saved is the credit shown.
 *
 * What the popup already promised is in test/r299-leave-credit-dialogs.dom.test.tsx (now against the page) and what the save does
 * is in test/add-replacement-credit-unreadable-3f49a779.test.ts. Fictional people and dates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  CONTEXT,
  LOCALES,
  OFF_DATE,
  REST_DATE,
  WORK_DATE,
  at,
  attendanceState,
  dateInput,
  dayFacts,
  enterDate,
  enterReason,
  enterTimes,
  mountGrantPage,
  pickEmployee,
  posted,
  rosterDay,
  submitButton,
} from './helpers/replacement-credit-grant';
import type { LeaveCreditGrantAnswer } from '../lib/leave-credit-grant';

const { router } = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/leave-credit/new', useSearchParams: () => new URLSearchParams() }));

const LIST = '/admin/leave-config/leave-credit';
const confirmed = vi.fn(() => false);
beforeEach(() => {
  for (const mock of [router.push, router.replace, router.refresh, confirmed]) mock.mockClear();
  confirmed.mockReturnValue(false);
  vi.stubGlobal('confirm', confirmed);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const press = (element: Element) => act(async () => void fireEvent.click(element));
const plain = (text: string) => text.replace(/<\/?b>/g, '');
/** One rest day of nine hours, complete and ready to add. */
async function fillOne(date = REST_DATE) {
  await pickEmployee();
  await enterDate(date);
  await enterTimes('08:00', '17:00');
  await enterReason('Fictional stock take');
}
const ready = () => waitFor(() => expect(submitButton()).toBeEnabled());
const notice = () => screen.findByTestId('leave-credit-refused');

describe('saving', () => {
  it('posts one list of values per date, with the credit it shows', async () => {
    const { save } = mountGrantPage();
    await fillOne();
    await press(at('leave-credit-add-row'));
    await enterDate(WORK_DATE, 1);
    await enterTimes('18:00', '22:15', 1);
    await ready();
    expect(at('leave-credit-total')).toHaveTextContent('1.50 day(s) for 2 dates');
    await press(submitButton());
    const form = save.mock.calls[0][0];
    expect(Object.fromEntries([...new Set(form.keys())].map((name) => [name, form.getAll(name)]))).toEqual({
      employmentId: ['emp-1'],
      leaveTypeId: ['rl'],
      workedDate: [REST_DATE, WORK_DATE],
      dayType: ['rest_day', 'workday'],
      claimStart: ['08:00', '18:00'],
      claimEnd: ['17:00', '22:15'],
      shownDays: ['1', '0.5'],
      reason: ['Fictional stock take'],
    });
  });

  it('a second press while saving adds nothing, and nothing asks on the way to the list', async () => {
    let answer!: (value: LeaveCreditGrantAnswer) => void;
    const { save } = mountGrantPage({ save: () => new Promise((resolve) => { answer = resolve; }) });
    await fillOne();
    await ready();
    await press(submitButton());
    await press(submitButton());
    expect(submitButton()).toHaveAttribute('aria-busy', 'true');
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => answer({ navigate: `${LIST}?granted=1&days=1` }));
    // The extra Back entry is replaced, so Back from the list does not open this form again.
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`${LIST}?granted=1&days=1`));
    await press(submitButton());
    expect(save).toHaveBeenCalledTimes(1);
    expect(confirmed).not.toHaveBeenCalled();
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });

  it('a refusal keeps HR here with every value, the agreement included, and the reason in words', async () => {
    const { save, page, dayFacts: facts } = mountGrantPage({ context: { ...CONTEXT, firstSchedule: true, allowFirstSchedule: true }, save: async () => ({ error: 'This credit was refused for a fictional reason.' }) });
    await fillOne();
    await press(at('leave-credit-add-row'));
    await enterDate(OFF_DATE, 1);
    await enterTimes('09:00', '13:30', 1);
    const agreement = document.querySelector<HTMLInputElement>('input[name="firstScheduleConsent"]')!;
    await press(agreement);
    await ready();
    const readsBefore = facts.mock.calls.length;
    await press(submitButton());
    const refused = await notice();
    expect(refused).toHaveAttribute('role', 'alert');
    expect(refused).toHaveTextContent(`${page.notAdded} This credit was refused for a fictional reason.`);
    expect(refused).toHaveFocus();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect([posted('workedDate'), posted('claimStart'), posted('claimEnd')]).toEqual([[REST_DATE, OFF_DATE], ['08:00', '09:00'], ['17:00', '13:30']]);
    expect(posted('reason')).toEqual(['Fictional stock take']);
    expect(agreement.checked).toBe(true);
    // Something changed since the dates were read, so they are read again; then the same press works again.
    await waitFor(() => expect(facts.mock.calls.length).toBe(readsBefore + 2));
    await ready();
    await press(submitButton());
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('a lost answer is never called a refusal: HR is sent to look before adding it again', async () => {
    const { page } = mountGrantPage({ save: async () => { throw new Error('network'); } });
    await fillOne();
    await ready();
    await press(submitButton());
    expect(await notice()).toHaveTextContent(page.uncertain);
    expect(screen.getByTestId('leave-credit-refused')).not.toHaveTextContent(page.notAdded);
    expect(posted('workedDate')).toEqual([REST_DATE]);
  });

  it('the credit shown is not the credit worked out: nothing is saved, the new figure shows, and the next press posts it', async () => {
    const answers: LeaveCreditGrantAnswer[] = [{ figures: [{ workedDate: REST_DATE, claimStart: '08:00', claimEnd: '17:00', minutes: 300, days: 0.5 }] }, { navigate: LIST }];
    const { save, page } = mountGrantPage({ save: async () => answers.shift()! });
    await fillOne();
    await ready();
    expect(at('leave-credit-row-credit')).toHaveTextContent('1.00');
    await press(submitButton());
    const refused = await notice();
    expect(refused).toHaveTextContent(page.figuresChanged);
    expect(refused).toHaveTextContent('09-Aug-2026: 0.50 day(s)');
    expect(at('leave-credit-row-credit')).toHaveTextContent('0.50');
    expect(at('leave-credit-eligible-minutes')).toHaveTextContent('5h');
    expect(at('leave-credit-total')).toHaveTextContent('0.50');
    await ready();
    await press(submitButton());
    expect(save.mock.calls.map(([form]) => form.get('shownDays'))).toEqual(['1', '0.5']);
    // Other times are a new question: the figure belongs to the times it was worked out for.
    expect(posted('claimEnd')).toEqual(['17:00']);
  });

  it('that figure goes as soon as HR changes the times it was worked out for', async () => {
    mountGrantPage({ save: async () => ({ figures: [{ workedDate: REST_DATE, claimStart: '08:00', claimEnd: '17:00', minutes: 300, days: 0.5 }] }) });
    await fillOne();
    await ready();
    await press(submitButton());
    await notice();
    expect(at('leave-credit-row-credit')).toHaveTextContent('0.50');
    await enterTimes('08:00', '16:30');
    await waitFor(() => expect(at('leave-credit-row-credit')).toHaveTextContent('1.00'));
  });
});

describe('leaving', () => {
  it('Cancel asks once something is entered; Keep editing keeps it, Leave goes to the list', async () => {
    const { page } = mountGrantPage();
    await fillOne();
    await press(at('leave-credit-cancel'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(page.leaveTitle);
    await press(within(dialog).getByRole('button', { name: page.stay }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(at('leave-credit-cancel')).toHaveFocus();
    expect(posted('workedDate')).toEqual([REST_DATE]);
    expect(router.replace).not.toHaveBeenCalled();
    await press(at('leave-credit-cancel'));
    await press(within(await screen.findByRole('alertdialog')).getByRole('button', { name: page.leave }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(LIST));
  });

  it('nothing entered: Cancel just goes back', async () => {
    mountGrantPage();
    await press(at('leave-credit-cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(LIST));
  });

  it('a link in the menu and closing the tab ask too; a link that opens a new tab does not', async () => {
    const { page } = mountGrantPage();
    const inApp = Object.assign(document.body.appendChild(document.createElement('a')), { href: '/leave' });
    const newTab = Object.assign(document.body.appendChild(document.createElement('a')), { href: '/attendance', target: '_blank' });
    const click = (link: HTMLElement) => { const event = new MouseEvent('click', { bubbles: true, cancelable: true }); link.dispatchEvent(event); return event.defaultPrevented; };
    expect(click(inApp), 'nothing typed yet').toBe(false);
    await enterReason('Fictional stock take');
    expect(click(inApp), 'stayed').toBe(true);
    expect(confirmed).toHaveBeenCalledWith(`${page.leaveTitle} ${page.leaveBody}`);
    confirmed.mockReturnValue(true);
    expect(click(inApp), 'left').toBe(false);
    confirmed.mockClear();
    expect(click(newTab)).toBe(false);
    expect(confirmed).not.toHaveBeenCalled();
    const closing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    inApp.remove();
    newTab.remove();
  });
});

describe('the employee', () => {
  it('changing the employee asks first, clears that person’s dates and keeps the reason', async () => {
    const { page, context, dayFacts: facts } = mountGrantPage();
    await fillOne();
    await pickEmployee(1, false);
    const ask = await screen.findByRole('alertdialog');
    expect(ask).toHaveTextContent(page.changeTitle);
    await press(within(ask).getByRole('button', { name: page.stay }));
    expect(posted('employmentId')).toEqual(['emp-1']);
    expect(posted('workedDate')).toEqual([REST_DATE]);
    await pickEmployee(1, false);
    await press(within(await screen.findByRole('alertdialog')).getByRole('button', { name: page.change }));
    await waitFor(() => expect(posted('employmentId')).toEqual(['emp-2']));
    expect(context).toHaveBeenLastCalledWith('emp-2');
    expect(posted('workedDate')).toEqual(['']);
    expect(posted('reason')).toEqual(['Fictional stock take']);
    expect(screen.getByTestId('leave-credit-company')).toHaveTextContent('Fictional Retail Sdn Bhd');
    // The first person's date is never read for the second.
    expect(facts.mock.calls.filter(([, id]) => id === 'emp-2')).toEqual([]);
  });

  it('an employee whose rules cannot be read keeps the dates closed, and Try again opens them', async () => {
    let fail = true;
    const { page, copy } = mountGrantPage({ context: async () => { if (fail) throw new Error('network'); return CONTEXT; } });
    await pickEmployee(0, false);
    expect(await screen.findByTestId('leave-credit-employee-failed')).toHaveTextContent(page.employeeFailed);
    expect(dateInput()).toBeDisabled();
    fail = false;
    await press(within(screen.getByTestId('leave-credit-employee-failed')).getByRole('button', { name: copy.table.dayTypeRetry }));
    await waitFor(() => expect(dateInput()).toBeEnabled());
  });

  it('a company that has Replacement Credit switched off is refused in words', async () => {
    const { add } = mountGrantPage({ context: { ...CONTEXT, policyEnabled: false } });
    await fillOne();
    // The company's name for "company" is filled in, so only the start is compared.
    await waitFor(() => expect(screen.getByTestId('leave-credit-grant-refusal')).toHaveTextContent(add.policyOff.split(' [[')[0]));
    expect(submitButton()).toBeDisabled();
  });
});

const NETWORK = () => { throw new Error('Private driver detail'); };
/** [day type, its label, times HR enters, the credit they earn by the 4-hour and 8-hour rule] */
const KINDS = [
  ['rest_day', 'restDay', ['08:00', '17:00'], '1.00'],
  ['off_day', 'offDay', ['08:00', '12:30'], '0.50'],
  ['holiday', 'holiday', ['08:00', '17:00'], '1.00'],
  // Hours past the 18:00 shift end alone count on a working day.
  ['workday', 'workday', ['09:00', '22:00'], '0.50'],
] as const;

describe.each(KINDS)('attendance never stops HR: %s', (kind, label, [start, end], credit) => {
  const clocks = dayFacts(kind, '08:00:00', '23:30:00');
  const day = () => rosterDay(clocks);
  const cases = [
    ['the attendance read fails', { facts: NETWORK, day }, 'unavailable'],
    ['the overtime review fails', { facts: clocks, review: NETWORK }, 'unavailable'],
    ['both fail', { facts: NETWORK, review: NETWORK, day }, 'unavailable'],
    ['there is no attendance row', { facts: dayFacts(kind, null, null) }, 'known'],
    ['there is a clock-in only', { facts: dayFacts(kind, '08:54:00', null) }, 'known'],
    ['the row holds no clocking', { facts: dayFacts(kind, null, null, { attendanceRecordPresent: true }) }, 'known'],
  ] as const;

  it.each(cases)('%s', async (name, read, state) => {
    const { copy, page, save } = mountGrantPage(read);
    await pickEmployee();
    await enterDate(REST_DATE);
    await enterTimes(start, end);
    await enterReason('Fictional stock take');
    await waitFor(() => expect(attendanceState()).toBe(state));
    expect(at('leave-credit-day-type-label')).toHaveTextContent(copy.dayKind[label]);
    expect(at('leave-credit-row-credit')).toHaveTextContent(credit);
    await ready();
    const line = at('leave-credit-attendance');
    expect(line).not.toHaveTextContent('Private driver detail');
    if (state === 'unavailable') {
      expect(line).toHaveTextContent(plain(page.unavailable));
      expect(at('leave-credit-attendance-retry')).toBeEnabled();
    } else {
      expect(line).toHaveTextContent(name.includes('clock-in only') ? plain(page.noClockOut).replace('{clockIn}', '08:54') : plain(page.noRecords));
      expect(screen.queryByTestId('leave-credit-attendance-retry')).toBeNull();
    }
    await press(submitButton());
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('a real refusal still refuses', () => {
  it.each(['unavailable', 'stale', 'fractional', 'cashConflict'] as const)('%s, from the attendance read or from the review', async (reason) => {
    for (const read of [{ facts: () => ({ state: 'unavailable' as const, reason }) }, { review: async () => ({ basis: 'unavailable' as const, reason }) }]) {
      const { copy, save } = mountGrantPage(read);
      await fillOne();
      await waitFor(() => expect(attendanceState()).toBe('refused'));
      expect(screen.getByTestId('leave-credit-attendance-refused')).toHaveTextContent(copy.formulaReview.errors[reason]);
      expect(at('leave-credit-row-credit')).toHaveTextContent('—');
      expect(submitButton()).toBeDisabled();
      await act(async () => void fireEvent.submit(screen.getByTestId('leave-credit-request-form')));
      expect(save).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('a review that fails next to a read that refuses is a refusal', async () => {
    mountGrantPage({ facts: () => ({ state: 'unavailable', reason: 'cashConflict' }), review: NETWORK });
    await fillOne();
    await waitFor(() => expect(attendanceState()).toBe('refused'));
    expect(submitButton()).toBeDisabled();
  });

  it('while attendance is still being read, the button waits and says so', async () => {
    let answer!: () => void;
    const { page } = mountGrantPage({ facts: () => new Promise((resolve) => { answer = () => resolve(dayFacts('rest_day', '08:00:00', '17:00:00')); }) });
    await fillOne();
    // The day type is there already: it comes from the roster.
    await waitFor(() => expect(screen.getByTestId('leave-credit-day-type-label')).toBeVisible());
    expect(attendanceState()).toBe('checking');
    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveAccessibleDescription(page.checking);
    await act(async () => answer());
    await ready();
  });

  it('a date that already has a credit, a date entered twice, and too little time each say so', async () => {
    const { add, page } = mountGrantPage({ facts: (date) => dayFacts('rest_day', '08:00:00', '17:00:00', { alreadyCredited: date === OFF_DATE }) });
    await fillOne(OFF_DATE);
    await waitFor(() => expect(at('leave-credit-row-already-credited')).toHaveTextContent(add.alreadyCredited));
    expect(submitButton()).toBeDisabled();
    await enterDate(REST_DATE);
    await ready();
    await press(at('leave-credit-add-row'));
    await enterDate(REST_DATE, 1);
    expect(screen.getAllByTestId('leave-credit-row-duplicate')[0]).toHaveTextContent(page.duplicateDate);
    expect(submitButton()).toBeDisabled();
    await press(screen.getAllByTestId('leave-credit-remove-row')[1]);
    await enterTimes('08:00', '10:00');
    await waitFor(() => expect(screen.getByTestId('leave-credit-below-threshold')).toBeVisible());
    expect(submitButton()).toBeDisabled();
  });

  it('a working day at a company that credits none has no times to enter', async () => {
    const { copy } = mountGrantPage({ context: { ...CONTEXT, ordinaryDayAllowed: false } });
    await pickEmployee();
    await enterDate(WORK_DATE);
    await waitFor(() => expect(screen.getByTestId('leave-credit-ordinary-earns-nothing')).toHaveTextContent(copy.table.windowNotClaimed));
    expect(at('leave-credit-claim-start')).toBeDisabled();
    expect(submitButton()).toBeDisabled();
  });

  it('times without a date are not dropped in silence', async () => {
    mountGrantPage();
    await fillOne();
    await press(at('leave-credit-add-row'));
    await enterTimes('08:00', '17:00', 1);
    await waitFor(() => expect(attendanceState()).toBe('known'));
    expect(submitButton()).toBeDisabled();
    await press(screen.getAllByTestId('leave-credit-remove-row')[1]);
    await ready();
  });
});

describe('Try again', () => {
  it('succeeds after HR typed: nothing typed is lost and the attendance shows', async () => {
    let down = true;
    const { page } = mountGrantPage({ facts: (date) => { if (down) throw new Error('network'); return dayFacts('rest_day', '08:10:00', date === REST_DATE ? '16:20:00' : null); }, day: () => rosterDay(dayFacts('rest_day', null, null)) });
    await fillOne();
    await waitFor(() => expect(attendanceState()).toBe('unavailable'));
    down = false;
    const retry = at('leave-credit-attendance-retry');
    retry.focus();
    await press(retry);
    await waitFor(() => expect(attendanceState()).toBe('known'));
    expect(at('leave-credit-attendance')).toHaveTextContent(plain(page.pastClockOut).replace('{end}', '17:00').replace('{clockOut}', '16:20'));
    expect([posted('workedDate'), posted('claimStart'), posted('claimEnd'), posted('reason')]).toEqual([[REST_DATE], ['08:00'], ['17:00'], ['Fictional stock take']]);
    // The button is gone, so the keyboard moves to the one beside it and not to the top of the page.
    expect(at('leave-credit-view-records')).toHaveFocus();
    await ready();
  });

  it('a day type that cannot be read at all has its own', async () => {
    let down = true;
    const { copy } = mountGrantPage({ facts: NETWORK, review: NETWORK, day: (date) => { if (down) throw new Error('network'); return rosterDay(dayFacts('off_day', null, null), { scheduleName: date }); } });
    await fillOne();
    const retry = await screen.findByTestId('leave-credit-day-type-retry');
    expect(at('leave-credit-day-type')).toHaveTextContent(copy.table.dayTypeLookupFailed);
    // Without a day type there is no rule to go by.
    expect(submitButton()).toBeDisabled();
    down = false;
    await press(retry);
    await waitFor(() => expect(at('leave-credit-day-type-label')).toHaveTextContent(copy.dayKind.offDay));
    await ready();
    expect(posted('claimEnd')).toEqual(['17:00']);
  });
});

describe('told to a screen reader', () => {
  it('the total follows the figures once they rest, and each control is named with its date', async () => {
    const { copy, page } = mountGrantPage();
    await fillOne();
    await ready();
    await waitFor(() => expect(screen.getByTestId('leave-credit-total-said')).toHaveTextContent(`${page.total} 1.00 day(s) for 1 date`), { timeout: 3000 });
    expect(screen.getByTestId('leave-credit-total-said')).toHaveAttribute('role', 'status');
    const named = (field: string) => `${field}, 09-Aug-2026`;
    expect(dateInput()).toHaveAccessibleName(named(copy.workedDate));
    expect(at('leave-credit-claim-start')).toHaveAccessibleName(named(copy.sectionB.extendedStart));
    expect(at('leave-credit-claim-end')).toHaveAccessibleName(named(copy.sectionB.extendedEnd));
    expect(at('leave-credit-remove-row')).toHaveAccessibleName(named(page.remove));
    expect(at('leave-credit-view-records')).toHaveAccessibleName(named(page.viewRecords));
    // Each field points at what is said about its date.
    expect(dateInput()).toHaveAccessibleDescription(/clocked in 08:00/);
  });

  it.each(LOCALES)('%s: every sentence of the page is in that language', async (locale) => {
    const { container, page } = mountGrantPage({ locale, facts: NETWORK, review: NETWORK, day: () => rosterDay(dayFacts('rest_day', null, null)), save: async () => ({ figures: [{ workedDate: REST_DATE, claimStart: '08:00', claimEnd: '17:00', minutes: 300, days: 0.5 }] }) });
    await fillOne();
    await waitFor(() => expect(attendanceState()).toBe('unavailable'));
    expect(at('leave-credit-attendance')).toHaveTextContent(plain(page.unavailable));
    await press(submitButton());
    expect(await notice()).toHaveTextContent(page.figuresChanged);
    expect(container.textContent).not.toMatch(/MISSING_MESSAGE|admin\.leaveCredit\.|replacementRequest\./);
  });
});
