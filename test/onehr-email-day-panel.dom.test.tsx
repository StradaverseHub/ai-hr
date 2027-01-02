// @vitest-environment jsdom
/** The day panel of the email calendar: lists load once and on opening, reasons have words, and it works by keyboard. */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { EmailCalendarMonth } from '../app/performance/onehr/email-calendar-month';
import { LEFT_OUT_REASONS } from '../packs/performance/onehr/email-pick';

const actions = vi.hoisted(() => ({ emailDayAction: vi.fn(), emailDayListAction: vi.fn(), skipEmailAction: vi.fn(), restoreEmailAction: vi.fn() }));
vi.mock('../app/performance/onehr/email-calendar-actions', () => actions);

const DAY = '2031-03-10';
const entry = { email: 'reminder' as const, state: 'to_go' as const, time: '09:00', n: 2, open: true };
const calendar = { today: DAY, from: '2031-02-01', to: '2031-04-30', days: { [DAY]: [entry] }, timing: {} as never, events: [] };
const person = (name: string, n: number) => ({ key: `k${n}`, name, eid: `EX-00${n}`, unit: 'Example Unit' });
const list = {
  kind: 'now', held: null, unnamed: 1,
  gets: [{ ...person('Example Subject', 1), about: { tasks: 3 } }],
  left: [{ ...person('Sample Colleague', 2), reason: 'opted_out' }, { ...person('Invented Person', 3), reason: 'no_email' }],
};
const labels = new Proxy({}, { get: (_t, k: string) => (en.onehr.emailCalendar as unknown as Record<string, string>)[k] }) as never;

const panel = () => {
  render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">
    <EmailCalendarMonth cycleId="c1" calendar={calendar} labels={labels} />
  </NextIntlClientProvider>);
  return screen.getByRole('button', { name: /^10/ });
};
const openDay = async () => {
  fireEvent.click(panel());
  return within(await screen.findByRole('dialog'));
};

beforeEach(() => {
  actions.emailDayAction.mockResolvedValue({ emails: [{ ...entry, people: 1, left: 3, optedOut: 1, noEmail: 2 }] });
  actions.emailDayListAction.mockResolvedValue({ list });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('the day panel', () => {
  it('opens in the drawer with counts, reads no names until an email is opened, and closes on Escape', async () => {
    const drawer = await openDay();
    expect(await drawer.findByText(/Would get it: 1 · Left out: 3/)).toBeTruthy();
    expect(actions.emailDayListAction).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows it is working, and asks once however often the email is opened meanwhile', async () => {
    let arrive!: (v: unknown) => void;
    actions.emailDayListAction.mockReturnValue(new Promise((done) => { arrive = done; }));
    let drawer = await openDay();
    const show = await drawer.findByRole('button', { name: 'Show people' });
    fireEvent.click(show); fireEvent.click(show); fireEvent.click(show);
    expect(drawer.getByText('Working out who gets it…')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /^10/ }));
    drawer = within(await screen.findByRole('dialog'));
    fireEvent.click(await drawer.findByRole('button', { name: 'Show people' }));
    expect(actions.emailDayListAction).toHaveBeenCalledTimes(1);
    arrive({ list });
    expect(await drawer.findByText('Example Subject')).toBeTruthy();
  });

  it('shows both lists with reasons in words, filtered by chip and search', async () => {
    const drawer = await openDay();
    fireEvent.click(await drawer.findByRole('button', { name: 'Show people' }));
    expect(await drawer.findByText('Example Unit · Things waiting: 3')).toBeTruthy();
    expect(drawer.getByText('Example Unit · No email address')).toBeTruthy();
    expect(drawer.getByText('No sign-in account, so not listed by name: 1')).toBeTruthy();
    fireEvent.click(drawer.getByRole('radio', { name: 'Opted out (1)' }));
    expect(drawer.queryByText('Invented Person')).toBeNull();
    expect(drawer.getByText('Sample Colleague')).toBeTruthy();
    fireEvent.click(drawer.getByRole('radio', { name: 'All (2)' }));
    fireEvent.change(drawer.getByRole('searchbox'), { target: { value: 'EX-003' } });
    expect(drawer.getByText('Invented Person')).toBeTruthy();
    expect(drawer.queryByText('Sample Colleague')).toBeNull();
    expect(drawer.queryByText('Example Subject')).toBeNull();
  });

  it('asks again for an open list once the day has been skipped', async () => {
    actions.skipEmailAction.mockResolvedValue({ done: true });
    // jsdom refuses the null submitter that browsers accept.
    const real = HTMLFormElement.prototype.requestSubmit;
    const submit = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(
      function (this: HTMLFormElement, by?: HTMLElement | null) { real.call(this, ...(by ? [by] : [])); });
    onTestFinished(() => submit.mockRestore());
    const drawer = await openDay();
    fireEvent.click(await drawer.findByRole('button', { name: 'Show people' }));
    await drawer.findByText('Example Subject');
    fireEvent.click(drawer.getByRole('button', { name: 'Skip' }));
    const ask = within(await screen.findByRole('alertdialog'));
    fireEvent.change(ask.getByRole('textbox'), { target: { value: 'Example' } });
    fireEvent.click(ask.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(actions.emailDayListAction).toHaveBeenCalledTimes(2));
    expect(await drawer.findByText('Example Subject')).toBeTruthy();
    expect(actions.skipEmailAction).toHaveBeenCalledWith({ email: 'reminder', day: DAY, reason: 'Example' });
  });

  it('says why a list failed and asks again on request', async () => {
    actions.emailDayListAction.mockResolvedValueOnce({ error: 'Not allowed.' });
    const drawer = await openDay();
    fireEvent.click(await drawer.findByRole('button', { name: 'Show people' }));
    expect(await drawer.findByText('Not allowed.')).toBeTruthy();
    fireEvent.click(drawer.getByRole('button', { name: 'Try again' }));
    expect(await drawer.findByText('Example Subject')).toBeTruthy();
    expect(actions.emailDayListAction).toHaveBeenCalledTimes(2);
  });
});

describe('the words for why someone is left out', () => {
  it.each(Object.entries({ en, ms, ta, th, vi: vi_, zh }))('has words for every reason in %s', (_lang, messages) => {
    const why = (messages.onehr.emailCalendar as unknown as { why: Record<string, string> }).why;
    expect(Object.keys(why).sort()).toEqual([...LEFT_OUT_REASONS].sort());
    expect(Object.values(why).every((w) => w.trim().length > 0)).toBe(true);
  });
});
