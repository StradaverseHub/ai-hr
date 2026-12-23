/**
 * Board cc6006e7 (stage 1): Replacement Credit Configuration in the browser. The server actions are stand-ins; what is
 * checked is what the page shows and what it SENDS.
 *
 *  - Save sends every setting of the four sections, from closed sections too, and the count of the unit not in use as stored
 *    (29246f3d, whose expiry box this page took over);
 *  - a refusal keeps what HR typed, opens the section with the problem and goes to its box;
 *  - a newer version of the settings never overwrites HR's own edits, and a save names the version it was made on;
 *  - Start and Stop do nothing before the confirmation, which says what happens to credits already held;
 *  - who may ask: the eleven filters without Company, the older kinds of choice in words, Save Selection's two shapes;
 *  - Change history shows who, the old value and the new one, and "Not recorded" where the old one was never kept.
 * The services behind the actions are proven against Postgres in test/replacement-credit-settings-cc6006e7.test.ts, and that
 * nothing moves in test/cc6006e7-replacement-credit-rendered.test.ts. Names are fictional.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/leave-credit/rules', useSearchParams: () => new URLSearchParams() }));
const actions = vi.hoisted(() => ({
  saveReplacementCreditSettingsAction: vi.fn(),
  setReplacementCreditInUseAction: vi.fn(),
  searchReplacementRequestSelectionAction: vi.fn(),
  saveReplacementRequestSelectionAction: vi.fn(),
  listReplacementRequestEmployeesAction: vi.fn(),
  listReplacementCreditHistoryAction: vi.fn(),
}));
vi.mock('../app/admin/leave-config/leave-credit/rules/actions', () => actions);

import { ReplacementCreditConfiguration, type ReplacementCreditConfigurationProps } from '../app/admin/leave-config/leave-credit/rules/configuration';
import { firstConversionTables, type ConversionTables, type ConversionVersion } from '../lib/replacement-credit-conversion';
import { REPLACEMENT_CREDIT_SETTING_NAMES, type ReplacementCreditSettings } from '../lib/replacement-credit-settings';
import { REQUEST_SELECTION_AXES } from '../lib/replacement-request-selection';

const words = en.admin.replacementCreditConfig;
const COMPANY = '00000000-0000-4000-8000-0000000000c1';
const OPS = '00000000-0000-4000-8000-0000000000d1';
const STORED: ReplacementCreditSettings = {
  extendedHoursEnabled: true, extendedBreakMinutes: 30, extendedGraceMinutes: 10,
  allowFirstScheduleEligible: false, expiryBasis: 'approval_date', expiryUnit: 'days', expiryDays: 90, expiryMonths: 3, expiryFixedDay: null, expiryFixedMonth: null, onExpiry: 'convert_to_pay',
  carryForwardAtYearEnd: true, employeeRequestEnabled: true,
};
/** Stage 2: the company's first conversion tables, 4 and 8 hours on every kind of day. */
const TODAY = '2026-08-12';
const FIRST: ConversionVersion = { id: 'first', startsOn: null, tables: firstConversionTables() };
const FIELDS = REQUEST_SELECTION_AXES.map((name) => ({ name, label: name === 'departmentIds' ? 'Department' : name, options: name === 'departmentIds' ? [{ value: OPS, label: 'Operations' }] : [{ value: `${name}-1`, label: `${name} one` }] }));
type Requests = NonNullable<ReplacementCreditConfigurationProps['requests']>;
const REQUESTS: Requests = {
  selection: { source: 'saved', mode: 'criteria', criteria: { departmentIds: [OPS] }, namedCount: 0, filtersAndNamed: false, otherCompanyOnly: false, version: 'choice-1' },
  mayAsk: 18, active: 64, pendingRequests: 0, pendingCapped: false,
};
const propsOf = (over: Partial<ReplacementCreditConfigurationProps> = {}): ReplacementCreditConfigurationProps => ({
  title: 'Replacement Credit Configuration', description: null, map: null,
  company: { id: COMPANY, name: 'Fictional Trading' },
  companyOptions: [{ value: COMPANY, label: 'Fictional Trading', href: '/x?company=1' }, { value: 'second', label: 'Fictional Services', href: '/x?company=2' }],
  inUse: true, settings: STORED, conversion: { versions: [FIRST], today: TODAY }, version: 'v1', requests: REQUESTS, filterFields: FIELDS, ...over,
});
const tree = (over: Partial<ReplacementCreditConfigurationProps> = {}) => (
  <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>
    <ReplacementCreditConfiguration {...propsOf(over)} />
  </NextIntlClientProvider>
);
const box = <T extends HTMLElement = HTMLInputElement>(name: string) => document.querySelector<T>(`form [name="${name}"]`)!;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const button = (name: string) => within(screen.getByTestId('replacement-credit-bar')).getByRole<HTMLButtonElement>('button', { name });
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const status = () => screen.getByTestId('replacement-credit-status').textContent;
const isOpen = (section: string) => !screen.getByTestId(`replacement-credit-section-${section}`).querySelector<HTMLElement>('[id$="' + section + '"]')!.hidden;
const summary = (section: string) => screen.getByTestId(`replacement-credit-summary-${section}`).textContent;
/** What the last Save sent. */
const sent = () => actions.saveReplacementCreditSettingsAction.mock.calls.at(-1)![0] as { companyId: string; version: string; settings: ReplacementCreditSettings; conversion: { startsOn: string | null; tables: ConversionTables } };

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  for (const f of Object.values(router)) f.mockReset();
  let n = 1;
  actions.saveReplacementCreditSettingsAction.mockImplementation(async () => ({ ok: true, version: `v${++n}` }));
  actions.setReplacementCreditInUseAction.mockResolvedValue({ ok: true });
  actions.saveReplacementRequestSelectionAction.mockResolvedValue({ ok: true });
  actions.searchReplacementRequestSelectionAction.mockResolvedValue({ ok: true, value: { rows: [], more: false, matching: 18, matchingCapped: false, selected: 18 } });
  actions.listReplacementRequestEmployeesAction.mockResolvedValue({ ok: true, value: { rows: [], more: false } });
  actions.listReplacementCreditHistoryAction.mockResolvedValue({ ok: true, value: { entries: [], more: false } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('four sections, one Save', () => {
  it('shows a summary on each section, opens and closes them, and has nothing to save before an edit', async () => {
    render(tree());
    expect(['conversion', 'expiry', 'carryForward', 'requests'].map(summary)).toEqual([
      '4 h = 0.5 day, 8 h = 1 day', '90 days from Approval Date, then paid out', 'Carried forward, own expiry date kept', 'On, 18 employees may ask',
    ]);
    expect(['conversion', 'expiry', 'carryForward', 'requests'].map(isOpen)).toEqual([false, false, false, true]);
    const toggle = within(screen.getByTestId('replacement-credit-section-expiry')).getByRole('button', { name: /Credit Expiry/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await press(toggle);
    expect([toggle.getAttribute('aria-expanded'), isOpen('expiry')]).toEqual(['true', true]);
    await press(toggle);
    expect(isOpen('expiry')).toBe(false);
    expect([status(), button('Save').disabled, button('Cancel').disabled]).toEqual([words.noChanges, true, true]);
    fireEvent.submit(box('expiryDays').form!);
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
  });

  it('one edit in one section sends every setting, closed sections as they are stored', async () => {
    render(tree());
    fireEvent.click(box('carryForwardAtYearEnd'));
    expect(summary('carryForward')).toBe(words.summaryCarryNo);
    expect(status()).toBe('1 unsaved change.');
    await press(button('Save'));
    expect(sent()).toEqual({ companyId: COMPANY, version: 'v1', settings: { ...STORED, carryForwardAtYearEnd: false }, conversion: { startsOn: null, tables: firstConversionTables() } });
    expect(Object.keys(sent().settings).sort()).toEqual([...REPLACEMENT_CREDIT_SETTING_NAMES].sort());
    expect(status()).toBe(words.saved);
    // The page below the frame is drawn again; the frame is not.
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('every box reaches its own setting and no other', async () => {
    const edits: Partial<Record<keyof ReplacementCreditSettings, string | boolean>> = {
      extendedHoursEnabled: false, extendedBreakMinutes: '45',
      extendedGraceMinutes: '0', allowFirstScheduleEligible: true, expiryBasis: 'applied_date', expiryDays: '120', onExpiry: 'lapse', carryForwardAtYearEnd: false, employeeRequestEnabled: false,
    };
    render(tree());
    for (const [name, value] of Object.entries(edits)) {
      if (typeof value === 'boolean') fireEvent.click(box(name));
      else type(name, value);
      await press(button('Save'));
      const expected = { ...sent().settings, [name]: typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value };
      expect(sent().settings, name).toEqual(expected);
      const unedited = REPLACEMENT_CREDIT_SETTING_NAMES.filter((k) => !(k in edits) || Object.keys(edits).indexOf(k) > Object.keys(edits).indexOf(name));
      for (const k of unedited) expect(sent().settings[k], `${name} left ${k} alone`).toBe(STORED[k]);
    }
  });

  it('Cancel puts back what is stored, and "08" is the same number as "8"', async () => {
    render(tree({ settings: { ...STORED, extendedGraceMinutes: 8 } }));
    type('extendedGraceMinutes', '08');
    expect(status()).toBe(words.noChanges);
    type('extendedGraceMinutes', '15');
    fireEvent.click(box('employeeRequestEnabled'));
    expect(status()).toBe('2 unsaved changes.');
    await press(button('Cancel'));
    expect([box('extendedGraceMinutes').value, box('employeeRequestEnabled').checked, status()]).toEqual(['8', true, words.noChanges]);
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
  });
});

describe('Credit Expiry: one count box, named by its unit (29246f3d)', () => {
  it('sends both counts whichever unit is in use, the one not on screen as stored', async () => {
    render(tree());
    expect(box('expiryMonths')).toBeNull();
    type('expiryDays', '60');
    await press(button('Save'));
    expect(sent().settings).toMatchObject({ expiryUnit: 'days', expiryDays: 60, expiryMonths: 3 });
    fireEvent.change(box<HTMLSelectElement>('expiryUnit'), { target: { value: 'months' } });
    expect(box('expiryDays')).toBeNull();
    expect(screen.getByLabelText('Number of months')).toBe(box('expiryMonths'));
    expect(summary('expiry')).toBe('3 months from Approval Date, then paid out');
    type('expiryMonths', '6');
    await press(button('Save'));
    expect(sent().settings).toMatchObject({ expiryUnit: 'months', expiryDays: 60, expiryMonths: 6 });
  });

  it('a count typed and then left for the other unit is not saved, and does not count as a change', async () => {
    render(tree());
    type('expiryDays', '999999');
    fireEvent.change(box<HTMLSelectElement>('expiryUnit'), { target: { value: 'months' } });
    expect(status()).toBe('1 unsaved change.');
    await press(button('Save'));
    expect(sent().settings).toMatchObject({ expiryUnit: 'months', expiryDays: 90, expiryMonths: 3 });
  });
});

describe('Credit Expiry: a fixed calendar date (stage 3)', () => {
  const unit = (value: string) => fireEvent.change(box<HTMLSelectElement>('expiryUnit'), { target: { value } });
  const life = () => screen.getByTestId('replacement-credit-life').textContent;
  const note = () => document.getElementById(box('expiryFixedDay').getAttribute('aria-describedby')!)!;

  it('is the third choice, starts from 31 December, and says how short a credit\'s life can be', async () => {
    render(tree());
    expect([...box<HTMLSelectElement>('expiryUnit').options].map((o) => [o.value, o.textContent])).toEqual([['days', 'Days'], ['months', 'Months'], ['fixed_date', 'Fixed calendar date']]);
    expect(life()).toBe('Every credit lasts equally long, counted from its Approval Date.');
    unit('fixed_date');
    expect([box('expiryDays'), box('expiryMonths')]).toEqual([null, null]);
    expect([screen.getByLabelText('Day'), screen.getByLabelText('Month')]).toEqual([box('expiryFixedDay'), box('expiryFixedMonth')]);
    expect([box('expiryFixedDay').value, box('expiryFixedMonth').value, note().textContent]).toEqual(['31', '12', words.fixedDateHint]);
    expect(summary('expiry')).toBe('Next 31 December from Approval Date, then paid out');
    expect(life()).toBe('Shortest life: a credit with Approval Date 31 December expires that same day, and one from the day before lasts one day.');
    expect(status(), 'the day and the month come with the choice').toBe('1 unsaved change.');
    await press(button('Save'));
    expect(sent().settings).toEqual({ ...STORED, expiryUnit: 'fixed_date', expiryFixedDay: 31, expiryFixedMonth: 12 });
  });

  it('says what happens to a credit approved too late, and to 29 February in another year', () => {
    render(tree());
    unit('fixed_date');
    type('expiryBasis', 'worked_date');
    type('onExpiry', 'lapse');
    expect(summary('expiry')).toBe('Next 31 December from Overtime Date, then lapses');
    expect(life()).toBe('Shortest life: a credit with Overtime Date 31 December expires that same day, and one from the day before lasts one day. If approval comes after that date, no credit is given, because it has already expired.');
    type('expiryBasis', 'approval_date');
    type('expiryFixedMonth', '2');
    type('expiryFixedDay', '29');
    expect(life()).toBe('Shortest life: a credit with Approval Date 29 February expires that same day, and one from the day before lasts one day. In a year without 29 February, the credit expires on 28 February.');
  });

  it('a day the month does not have is said at once, and Save sends nothing until it is corrected', async () => {
    render(tree());
    unit('fixed_date');
    type('expiryFixedMonth', '4');
    expect([note().textContent, box('expiryFixedDay').getAttribute('aria-invalid'), life(), summary('expiry')]).toEqual([words.fixedDateBad, 'true', '', 'Next — from Approval Date, then paid out']);
    await press(button('Save'));
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    expect(isOpen('expiry')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(box('expiryFixedDay')));
    expect(within(screen.getByTestId('replacement-credit-note')).getByText(words.errorCheckBoxes)).toBeTruthy();
    type('expiryFixedDay', '30');
    expect([note().textContent, box('expiryFixedDay').getAttribute('aria-invalid'), screen.queryByTestId('replacement-credit-note')]).toEqual([words.fixedDateHint, null, null]);
    await press(button('Save'));
    expect(sent().settings).toMatchObject({ expiryUnit: 'fixed_date', expiryFixedDay: 30, expiryFixedMonth: 4 });
  });

  it('left for another unit it is not sent, keeps its day while the page is open, and Cancel puts back what is stored', async () => {
    render(tree({ settings: { ...STORED, expiryUnit: 'fixed_date', expiryFixedDay: 15, expiryFixedMonth: 6 } }));
    expect(summary('expiry')).toBe('Next 15 June from Approval Date, then paid out');
    type('expiryFixedDay', '16');
    expect(status()).toBe('1 unsaved change.');
    unit('days');
    expect(status()).toBe('1 unsaved change.');
    await press(button('Save'));
    expect(sent().settings).toEqual({ ...STORED, expiryUnit: 'days' });
    unit('fixed_date');
    expect([box('expiryFixedDay').value, box('expiryFixedMonth').value]).toEqual(['16', '6']);
    await press(button('Cancel'));
    expect([box<HTMLSelectElement>('expiryUnit').value, status()]).toEqual(['days', words.noChanges]);
  });
});

describe('a save that is refused', () => {
  it('a number out of range is refused in the page: the closed section opens at its box, and nothing typed is lost', async () => {
    render(tree());
    type('extendedBreakMinutes', '1441');
    fireEvent.click(box('carryForwardAtYearEnd'));
    await press(button('Save'));
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    expect(isOpen('conversion')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(box('extendedBreakMinutes')));
    expect(box('extendedBreakMinutes').getAttribute('aria-invalid')).toBe('true');
    const limits = document.getElementById(box('extendedBreakMinutes').getAttribute('aria-describedby')!)!;
    expect(limits.className).toContain('text-destructive');
    expect(within(screen.getByTestId('replacement-credit-note')).getByText(words.errorCheckBoxes)).toBeTruthy();
    expect([box('extendedBreakMinutes').value, box('carryForwardAtYearEnd').checked, status()]).toEqual(['1441', false, '2 unsaved changes.']);
    // Correcting the box takes its message away; the other edit is still there and both are saved.
    type('extendedBreakMinutes', '241');
    expect([limits.textContent, limits.className.includes('text-destructive'), screen.queryByTestId('replacement-credit-note')]).toEqual(['From 0 to 1440', false, null]);
    await press(button('Save'));
    expect(sent().settings).toMatchObject({ extendedBreakMinutes: 241, carryForwardAtYearEnd: false });
  });

  it('the server refuses: its words are shown, the edits stay, and the note closes', async () => {
    actions.saveReplacementCreditSettingsAction.mockResolvedValue({ ok: false, error: words.errorStaleSettings });
    render(tree());
    type('expiryDays', '60');
    await press(button('Save'));
    expect(screen.getByRole('alert').textContent).toBe(words.errorStaleSettings);
    expect([box('expiryDays').value, status(), button('Save').disabled]).toEqual(['60', '1 unsaved change.', false]);
    expect(router.replace).not.toHaveBeenCalled();
    await press(screen.getByRole('button', { name: words.closeNote }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the settings change while the page is open', () => {
  it('a save is made on the version it was drawn from, and the next one on the version it got back', async () => {
    const view = render(tree());
    type('expiryDays', '60');
    await press(button('Save'));
    expect(sent().version).toBe('v1');
    // The page is drawn again with what was saved.
    view.rerender(tree({ settings: { ...STORED, expiryDays: 60 }, version: 'v2' }));
    expect([box('expiryDays').value, status()]).toEqual(['60', words.saved]);
    type('expiryDays', '61');
    await press(button('Save'));
    expect(sent()).toMatchObject({ version: 'v2', settings: { ...STORED, expiryDays: 61 } });
  });

  it('newer settings from someone else arrive under HR\'s own edits, which stay unsaved', async () => {
    const view = render(tree());
    type('expiryDays', '60');
    view.rerender(tree({ settings: { ...STORED, extendedGraceMinutes: 20, expiryDays: 45 }, version: 'v9' }));
    expect([box('expiryDays').value, box('extendedGraceMinutes').value, status()]).toEqual(['60', '20', '1 unsaved change.']);
    await press(button('Save'));
    expect(sent()).toMatchObject({ version: 'v9', settings: { ...STORED, extendedGraceMinutes: 20, expiryDays: 60 } });
  });

  it('what HR types while a save runs is kept as a new unsaved change', async () => {
    let finish = (_: unknown) => {};
    actions.saveReplacementCreditSettingsAction.mockImplementation(() => new Promise((r) => { finish = r; }));
    render(tree());
    type('expiryDays', '60');
    await press(button('Save'));
    expect([status(), button('Save').disabled]).toEqual([words.saving, true]);
    type('extendedGraceMinutes', '25');
    expect(button('Save').disabled, 'a second save on the same version would be refused').toBe(true);
    await act(async () => { finish({ ok: true, version: 'v2' }); });
    expect([box('expiryDays').value, box('extendedGraceMinutes').value, status()]).toEqual(['60', '25', '1 unsaved change.']);
  });

  it('another company opens at once, and asks first while something is unsaved', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(tree());
    const pick = () => fireEvent.change(screen.getByLabelText(en.admin.replacementLeave.companyFilterLabel), { target: { value: 'second' } });
    type('expiryDays', '60');
    pick();
    expect([confirm.mock.calls, router.push.mock.calls]).toEqual([[[words.leaveUnsaved]], []]);
    confirm.mockReturnValue(true);
    pick();
    expect(router.push).toHaveBeenCalledWith('/x?company=2', { scroll: false });
  });
});

describe('Start and Stop ask first', () => {
  it('Stop says what happens to credits held and to waiting requests, and does nothing until it is confirmed', async () => {
    render(tree({ requests: { ...REQUESTS, pendingRequests: 2 } }));
    await press(screen.getByTestId('replacement-credit-stop'));
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Stop using Replacement Credit in Fictional Trading?');
    expect(dialog.textContent).toContain('Credits already held stay valid until their own expiry date');
    expect(dialog.textContent).toContain('2 requests are waiting for a decision and can then only be rejected or cancelled.');
    expect(dialog.textContent).not.toContain(words.stopUnsaved);
    await press(within(dialog).getByRole('button', { name: en.components.confirmSubmit.cancel }));
    expect(actions.setReplacementCreditInUseAction).not.toHaveBeenCalled();
    type('expiryDays', '60');
    await press(screen.getByTestId('replacement-credit-stop'));
    dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(words.stopUnsaved);
    await press(within(dialog).getByRole('button', { name: words.stop }));
    expect(actions.setReplacementCreditInUseAction.mock.calls).toEqual([[{ companyId: COMPANY, inUse: false }]]);
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(1));
  });

  it('Start says what starts and that held credits do not change; a refusal is shown', async () => {
    actions.setReplacementCreditInUseAction.mockResolvedValue({ ok: false, error: 'Choose a company you manage.' });
    render(tree({ inUse: false, requests: null, settings: { ...STORED, employeeRequestEnabled: false } }));
    expect(document.querySelectorAll('form')).toHaveLength(0);
    await press(screen.getByTestId('replacement-credit-start'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(words.startBody);
    expect(actions.setReplacementCreditInUseAction).not.toHaveBeenCalled();
    await press(within(dialog).getByRole('button', { name: words.start }));
    expect(actions.setReplacementCreditInUseAction.mock.calls).toEqual([[{ companyId: COMPANY, inUse: true }]]);
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a company you manage.');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('a company whose employee requests were on when it stopped is told that they may ask again at once', async () => {
    render(tree({ inUse: false }));
    await press(screen.getByTestId('replacement-credit-start'));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('18 employees may ask again straight away');
  });
});

describe('Employee Request Permission', () => {
  const choice = () => screen.getByTestId('replacement-request-choice').textContent;
  const number = () => screen.getByTestId('replacement-request-number').textContent;

  it('says who may ask and how many, and what the number means while the switch is off', () => {
    render(tree());
    expect([choice(), number()]).toEqual(['Everyone matching: Operations', '18 of 64 employees may ask today']);
    fireEvent.click(box('employeeRequestEnabled'));
    expect([number(), summary('requests')]).toEqual(['18 of 64 employees could ask if this were on', words.summaryRequestsOff]);
  });

  it.each([
    ['no choice saved', { source: 'earlier', mode: 'criteria', criteria: {} }, 'Everyone in this company', null],
    ['older filters', { source: 'earlier', mode: 'criteria', criteria: { departmentIds: [OPS] } }, 'Everyone matching: Operations', null],
    ['older filters and people', { source: 'earlier', mode: 'criteria', criteria: { departmentIds: [OPS] }, namedCount: 2, filtersAndNamed: true }, 'Everyone matching: Operations, and 2 employees by name', /these filters and also 2 employees by name; 18 employees may ask now/],
    ['older people only', { source: 'earlier', mode: 'named', criteria: {}, namedCount: 3 }, 'Only the employees ticked (3)', null],
    ['older company list without this company', { source: 'earlier', mode: 'criteria', criteria: {}, otherCompanyOnly: true }, 'Nobody in this company', /names other companies only/],
    ['a department that left the list', { source: 'saved', mode: 'criteria', criteria: { departmentIds: ['gone'] } }, 'Everyone matching: No longer listed', null],
  ] as const)('%s, in words, with a note only where the panel cannot hold the older choice', async (_name, selection, text, note) => {
    render(tree({ requests: { ...REQUESTS, selection: { ...REQUESTS.selection, ...selection } as unknown as Requests['selection'] } }));
    expect(choice()).toBe(text);
    await press(screen.getByTestId('replacement-request-select'));
    const shown = screen.queryByTestId('replacement-request-earlier-note');
    if (note) expect(shown!.textContent).toMatch(note);
    else expect(shown).toBeNull();
    expect(actions.saveReplacementRequestSelectionAction).not.toHaveBeenCalled();
  });

  it('the panel has the eleven filters and no Company, opens on the saved filters, and saves them for later joiners', async () => {
    render(tree());
    await press(screen.getByTestId('replacement-request-select'));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByText('Select eligible employees: Fictional Trading')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('selection-count').textContent).toBe('18 selected'));
    const query = actions.searchReplacementRequestSelectionAction.mock.calls[0][0];
    expect(query).toMatchObject({ companyId: COMPANY, filter: { search: '', criteria: { departmentIds: [OPS] } }, after: null });
    expect(query.ops).toEqual([{ kind: 'clear' }, { kind: 'addFiltered', filter: { criteria: { departmentIds: [OPS] } } }]);
    for (const f of FIELDS) expect(within(panel).getAllByText(f.label).length, f.name).toBeGreaterThan(0);
    expect(FIELDS).toHaveLength(11);
    expect(within(panel).queryByText('Company')).toBeNull();
    expect(within(panel).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['', 'Employee', 'Department', 'Job Grade', 'Employment Type']);
    await press(within(panel).getByRole('button', { name: 'Save Selection' }));
    expect(actions.saveReplacementRequestSelectionAction.mock.calls).toEqual([[{ companyId: COMPANY, version: 'choice-1', mode: 'criteria', criteria: { departmentIds: [OPS] } }]]);
  });

  it('only the employees ticked: sends the changes HR made, and a refusal stays in the panel', async () => {
    const row = { employmentId: '00000000-0000-4000-8000-0000000000e1', name: 'Fictional Employee', employeeCode: 'FX-1', company: 'Fictional Trading', department: 'Operations', jobGrade: null, employmentType: 'full_time', selected: false };
    actions.searchReplacementRequestSelectionAction.mockResolvedValue({ ok: true, value: { rows: [row], more: false, matching: 1, matchingCapped: false, selected: 0 } });
    actions.saveReplacementRequestSelectionAction.mockResolvedValue({ ok: false, error: words.errorEmptyNamed });
    render(tree({ requests: { ...REQUESTS, selection: { ...REQUESTS.selection, mode: 'named', criteria: {}, namedCount: 4 } } }));
    await press(screen.getByTestId('replacement-request-select'));
    const tick = await screen.findByRole('checkbox', { name: 'Include Fictional Employee' });
    expect(tick.closest('tr')!.textContent).toBe('Fictional EmployeeFX-1OperationsFull-time');
    fireEvent.click(tick);
    await waitFor(() => expect(actions.searchReplacementRequestSelectionAction).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save Selection' }).disabled).toBe(false));
    await press(screen.getByRole('button', { name: 'Save Selection' }));
    expect(actions.saveReplacementRequestSelectionAction.mock.calls).toEqual([[{ companyId: COMPANY, version: 'choice-1', mode: 'named', ops: [{ kind: 'add', employmentIds: [row.employmentId] }] }]]);
    expect(screen.getByRole('alert').textContent).toBe(words.errorEmptyNamed);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('View list shows who may ask, in the panel\'s columns', async () => {
    actions.listReplacementRequestEmployeesAction.mockResolvedValue({ ok: true, value: { rows: [{ employmentId: 'e1', name: 'Fictional Employee', employeeCode: 'FX-1', company: 'Fictional Trading', department: 'Operations', jobGrade: 'G2', employmentType: 'contract' }], more: false } });
    render(tree());
    await press(screen.getByTestId('replacement-request-view-list'));
    const drawer = await screen.findByRole('dialog');
    await waitFor(() => expect(within(drawer).getAllByRole('row')).toHaveLength(2));
    expect(drawer.textContent).toContain('Employees who may ask: Fictional Trading');
    expect(within(drawer).getAllByRole('row')[1].textContent).toBe('Fictional EmployeeFX-1OperationsG2Contract');
    expect(actions.listReplacementRequestEmployeesAction).toHaveBeenCalledWith({ companyId: COMPANY, after: null });
  });
});

describe('Change history', () => {
  it('shows who, the old value and the new one, and says when the old one was never recorded', async () => {
    const at = '2026-12-20T02:30:00.000Z';
    actions.listReplacementCreditHistoryAction
      .mockResolvedValueOnce({ ok: true, value: { more: true, entries: [
        { id: '3', sequence: 30, at, by: 'Fictional Administrator', kind: 'settings', previousRecorded: true, selection: null, changes: [{ field: 'expiryDays', from: 90, to: 60 }, { field: 'onExpiry', from: 'convert_to_pay', to: 'lapse' }, { field: 'autoAccrueOnApproval', from: false, to: true }] },
        { id: '2', sequence: 20, at, by: 'Fictional Administrator', kind: 'selection', previousRecorded: true, changes: [], selection: { from: { mode: 'earlier', criteria: {}, namedCount: 0, otherCompanyOnly: false }, to: { mode: 'named', count: 7 }, added: ['Employee One', 'Employee Two'], addedCount: 7, removed: [], removedCount: 0 } },
      ] } })
      .mockResolvedValueOnce({ ok: true, value: { more: false, entries: [{ id: '1', sequence: 10, at, by: null, kind: 'settings', previousRecorded: false, selection: null, changes: [{ field: 'expiryUnit', to: 'months' }] }] } });
    render(tree());
    await press(screen.getByTestId('replacement-credit-history-open'));
    const drawer = await screen.findByTestId('replacement-credit-history');
    await waitFor(() => expect(within(drawer).getAllByRole('heading')).toHaveLength(2));
    const rows = () => within(drawer).getAllByRole('row').map((r) => [...r.children].map((c) => c.textContent)).filter((r) => r[0] !== words.historyColSetting);
    const label = en.admin.replacementLeave;
    expect(rows()).toEqual([
      [label.expiryDays, '90', '60'],
      [label.onExpiry, label.expiryConvertToPay, label.expiryLapse],
      [label.autoAccrueLabel, label.off, label.on],
      [words.fieldWhoMayAsk, 'Everyone in this company', 'Only the employees ticked (7)'],
    ]);
    expect(drawer.textContent).toContain('20-Dec-2026');
    expect(drawer.textContent).toContain('by Fictional Administrator');
    expect(drawer.textContent).toContain('Added (7): Employee One, Employee Two and 5 more');
    await press(within(drawer).getByRole('button', { name: words.showMore }));
    expect(actions.listReplacementCreditHistoryAction.mock.calls.map(([x]) => x)).toEqual([{ companyId: COMPANY, before: undefined }, { companyId: COMPANY, before: 20 }]);
    await waitFor(() => expect(within(drawer).getAllByRole('heading')).toHaveLength(3));
    expect(rows().at(-1)).toEqual([label.expiryUnit, words.notRecorded, label.expiryUnitMonths]);
    expect(drawer.textContent).toContain(`by ${words.historySystem}`);
  });
});

describe('stage 2: the four conversion tables', () => {
  const DAYS = ['workday', 'off_day', 'rest_day', 'holiday'] as const;
  type Day = (typeof DAYS)[number];
  const table = (day: Day) => screen.getByTestId(`conversion-table-${day}`);
  const cell = (day: Day, row: number, part: 'hours' | 'minutes' | 'days') => table(day).querySelectorAll<HTMLInputElement>(`[name="conversion-${day}-${part}"]`)[row - 1];
  const put = (day: Day, row: number, part: 'hours' | 'minutes' | 'days', value: string) => fireEvent.change(cell(day, row, part), { target: { value } });
  const rows = (day: Day) => [...table(day).querySelectorAll('[data-testid="conversion-row"]')].map((r) => [...r.querySelectorAll('input')].map((x) => x.value).join(' '));
  const ends = (day: Day) => [...table(day).querySelectorAll('[data-testid="conversion-up-to"]')].map((x) => x.textContent);
  const badge = (day: Day) => within(table(day)).getByTestId('conversion-badge').textContent;
  const note = (day: Day) => within(table(day)).getByTestId('conversion-note').textContent;
  const hint = () => [...screen.getByTestId('conversion-date-hint').children].filter((x) => x.getAttribute('aria-hidden') === 'false').map((x) => x.textContent);
  const add = (day: Day) => press(within(table(day)).getByRole('button', { name: words.tableAdd }));
  const remove = (day: Day, name: string, row: number) => press(within(table(day)).getByRole('button', { name: `${name}: remove row ${row}` }));
  const starts = (iso: string) => fireEvent.change(box('conversionStartsOn'), { target: { value: iso } });
  const same = firstConversionTables();
  const LATER = '2026-09-01';
  /** The page with section 1 open: a closed section is not there for a screen reader, nor for these queries by role. */
  const opened = async (over: Partial<ReplacementCreditConfigurationProps> = {}) => {
    const view = render(tree(over));
    await press(within(screen.getByTestId('replacement-credit-section-conversion')).getByRole('button', { name: /Credit Conversion Rules/ }));
    expect(isOpen('conversion')).toBe(true);
    return view;
  };

  it('open on the rules of today, one table for each day type, with "up to" worked out', async () => {
    await opened();
    expect(DAYS.map((d) => within(table(d)).getByRole('heading').textContent)).toEqual(['Normal Working Day', 'Off Day', 'Rest Day', 'Public Holiday']);
    for (const d of DAYS) {
      expect(rows(d), d).toEqual(['4 00 0.50', '8 00 1.00']);
      expect(ends(d), d).toEqual(['less than 8h 00m', words.tableOpen]);
      expect([badge(d), note(d)], d).toEqual([words.tableSame, '']);
      // The first line is fixed: below the first start there is no credit.
      expect(within(table(d)).getAllByRole('row')[1].textContent, d).toBe('0h 00mless than 4h 00mNo credit');
    }
    expect([box('conversionStartsOn').value, box('conversionStartsOn').getAttribute('min'), hint()]).toEqual(['', TODAY, [words.conversionDateHint]]);
    // No type of day is chosen by the name of a weekday, and the page says so.
    expect(document.body.textContent).toContain('never from the name of the weekday');
  });

  it('a changed table needs a start date, from today on, and is sent in order with the other three as they are', async () => {
    await opened();
    put('rest_day', 1, 'hours', '9');
    put('rest_day', 1, 'minutes', '30');
    put('rest_day', 1, 'days', '1');
    put('rest_day', 2, 'days', '0,75');
    expect([rows('rest_day'), ends('rest_day')], 'a row stays where HR put it').toEqual([['9 30 1', '8 00 0,75'], [words.tableOpen, 'less than 9h 30m']]);
    expect([badge('rest_day'), note('rest_day'), status()]).toEqual([words.tableChanged, 'Today: 4h 00m = 0.50, 8h 00m = 1.00', '1 unsaved change.']);
    await press(button('Save'));
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    expect([hint(), box('conversionStartsOn').getAttribute('aria-invalid')]).toEqual([[words.conversionDateMissing], 'true']);
    await waitFor(() => expect(document.activeElement).toBe(box('conversionStartsOn')));
    starts('2026-08-11');
    await press(button('Save'));
    expect(hint()).toEqual(['Choose 12-Aug-2026 or later.']);
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    starts(LATER);
    expect([hint(), summary('conversion'), status()]).toEqual([[words.conversionDateHint], 'Rules from 01-Sep-2026', '2 unsaved changes.']);
    await press(button('Save'));
    expect(sent().conversion).toEqual({ startsOn: LATER, tables: { ...same, rest_day: [{ from: 480, days: 0.75 }, { from: 570, days: 1 }] } });
    expect(sent().settings, 'the other settings as they are stored').toEqual(STORED);
    expect([rows('rest_day'), status()], 'in order after the save, written the usual way').toEqual([['8 00 0.75', '9 30 1.00'], words.saved]);
  });

  it.each([
    ['no time', 'hours', 'x', 'Enter a start from 0h 01m to 24h 00m.'],
    ['past one day', 'hours', '25', 'Enter a start from 0h 01m to 24h 00m.'],
    ['sixty minutes', 'minutes', '60', 'Enter a start from 0h 01m to 24h 00m.'],
    ['the start of another row', 'hours', '8', 'Two rows start at 8h 00m. Change or remove one.'],
    ['more than a day', 'days', '1.5', 'Enter a credit from 0 to 1.00, with at most two decimals.'],
    ['three decimals', 'days', '0.125', 'Enter a credit from 0 to 1.00, with at most two decimals.'],
    ['nothing', 'days', '', 'Enter a credit from 0 to 1.00, with at most two decimals.'],
  ] as const)('a problem is named under its table and at the bar, and nothing can be saved: %s', async (_name, part, value, said) => {
    await opened();
    starts(LATER);
    put('holiday', 1, part, value);
    expect([badge('holiday'), note('holiday'), status(), button('Save').disabled]).toEqual(['1 problem', said, 'Fix 1 problem before saving: Public Holiday.', true]);
    expect(table('holiday').querySelectorAll('[aria-invalid="true"]').length).toBeGreaterThan(0);
    fireEvent.submit(box('conversionStartsOn').form!);
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    expect(DAYS.filter((d) => d !== 'holiday').map(badge), 'only its own table').toEqual([words.tableSame, words.tableSame, words.tableSame]);
    await press(button('Cancel'));
    expect([rows('holiday'), badge('holiday'), box('conversionStartsOn').value, status()]).toEqual([['4 00 0.50', '8 00 1.00'], words.tableSame, '', words.noChanges]);
  });

  it('rows are added, removed and copied; the copy is its own table afterwards', async () => {
    await opened();
    await add('off_day');
    expect([rows('off_day'), ends('off_day')]).toEqual([['4 00 0.50', '8 00 1.00', '9 00 1.00'], ['less than 8h 00m', 'less than 9h 00m', words.tableOpen]]);
    put('off_day', 3, 'hours', '6');
    put('off_day', 3, 'days', '0.8');
    await remove('off_day', 'Off Day', 1);
    expect(rows('off_day')).toEqual(['8 00 1.00', '6 00 0.8']);
    expect(document.activeElement?.textContent, 'the keyboard stays in the table').toBe(words.tableAdd);
    const copy = within(table('rest_day')).getByRole<HTMLSelectElement>('combobox', { name: 'Rest Day: copy from another day type' });
    expect([...copy.options].map((o) => o.textContent)).toEqual([words.tableCopy, 'Normal Working Day', 'Off Day', 'Public Holiday']);
    fireEvent.change(copy, { target: { value: 'off_day' } });
    expect([rows('rest_day'), copy.value]).toEqual([['8 00 1.00', '6 00 0.8'], '']);
    put('rest_day', 2, 'days', '0.9');
    expect([rows('rest_day')[1], rows('off_day')[1]]).toEqual(['6 00 0.9', '6 00 0.8']);
    // A day type may earn nothing at all: a table without a row.
    await remove('workday', 'Normal Working Day', 2);
    await remove('workday', 'Normal Working Day', 1);
    expect([rows('workday'), badge('workday')]).toEqual([[], words.tableChanged]);
    expect(within(table('workday')).getAllByRole('row')[1].textContent).toBe(`0h 00m${words.tableOpen}No credit`);
    starts(LATER);
    await press(button('Save'));
    expect(sent().conversion).toEqual({ startsOn: LATER, tables: { ...same, workday: [], off_day: [{ from: 360, days: 0.8 }, { from: 480, days: 1 }], rest_day: [{ from: 360, days: 0.9 }, { from: 480, days: 1 }] } });
  });

  it('a table has at most 24 rows', async () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ from: (i + 1) * 30, days: 0.01 * (i + 1) }));
    await opened({ conversion: { versions: [{ ...FIRST, tables: { ...same, holiday: many } }], today: TODAY } });
    const button24 = within(table('holiday')).getByRole<HTMLButtonElement>('button', { name: words.tableAdd });
    await add('holiday');
    expect([rows('holiday').length, button24.disabled]).toEqual([24, true]);
  });

  it('a change that waits is shown with its date; saving the rules of today takes it back without a date', async () => {
    const waiting: ConversionVersion = { id: 'next', startsOn: LATER, tables: { ...same, rest_day: [{ from: 60, days: 0.25 }] } };
    await opened({ conversion: { versions: [FIRST, waiting], today: TODAY } });
    expect([rows('rest_day'), badge('rest_day'), box('conversionStartsOn').value, summary('conversion'), status()])
      .toEqual([['1 00 0.25'], words.tableChanged, LATER, 'Rules from 01-Sep-2026', words.noChanges]);
    fireEvent.change(within(table('rest_day')).getByRole('combobox'), { target: { value: 'holiday' } });
    expect([badge('rest_day'), hint(), status()]).toEqual([words.tableSame, [words.conversionDateUnneeded], '2 unsaved changes.']);
    await press(button('Save'));
    expect(sent().conversion).toEqual({ startsOn: null, tables: same });
    expect([box('conversionStartsOn').value, status()]).toEqual(['', words.saved]);
  });

  it('rules that started today are in use: the first date offered is tomorrow, and the summary follows the rules in force', async () => {
    const own: ConversionVersion = { id: 'own', startsOn: TODAY, tables: { ...same, holiday: [{ from: 1, days: 1 }] } };
    const view = await opened({ conversion: { versions: [FIRST, own], today: TODAY } });
    expect([box('conversionStartsOn').getAttribute('min'), box('conversionStartsOn').value, badge('holiday'), summary('conversion')]).toEqual(['2026-08-13', '', words.tableSame, 'Rules from 12-Aug-2026']);
    view.unmount();
    await opened({ conversion: { versions: [{ ...FIRST, tables: { ...same, holiday: [] } }], today: TODAY } });
    expect(summary('conversion')).toBe(words.summaryOwnTables);
  });

  it('newer tables from someone else arrive under HR\'s own change of another table', async () => {
    const view = await opened();
    put('rest_day', 1, 'hours', '5');
    const newer: ConversionVersion = { id: 'next', startsOn: LATER, tables: { ...same, holiday: [{ from: 120, days: 1 }] } };
    view.rerender(tree({ conversion: { versions: [FIRST, newer], today: TODAY }, version: 'v9' }));
    expect([rows('rest_day'), rows('holiday'), box('conversionStartsOn').value]).toEqual([['5 00 0.50', '8 00 1.00'], ['2 00 1.00'], LATER]);
    await press(button('Save'));
    expect(sent()).toMatchObject({ version: 'v9', conversion: { startsOn: LATER, tables: { ...same, rest_day: [{ from: 300, days: 0.5 }, { from: 480, days: 1 }], holiday: [{ from: 120, days: 1 }] } } });
  });

  it('Change history shows the tables before and after, with their start date', async () => {
    actions.listReplacementCreditHistoryAction.mockResolvedValue({ ok: true, value: { more: false, entries: [
      { id: '1', sequence: 1, at: '2026-08-12T02:30:00.000Z', by: 'Fictional Administrator', kind: 'settings', previousRecorded: true, selection: null, changes: [], conversion: { from: null, to: { startsOn: LATER, tables: { ...same, workday: [] } } } },
    ] } });
    await opened();
    await press(screen.getByTestId('replacement-credit-history-open'));
    const drawer = await screen.findByTestId('replacement-credit-history');
    const row = await waitFor(() => within(drawer).getAllByRole('row').find((r) => r.textContent!.startsWith(words.fieldConversion))!);
    const [, from, to] = [...row.children].map((c) => c.textContent);
    expect(from).toBe(words.historyTablesNone);
    expect(to).toBe(['New rules for days worked from 01-Sep-2026', 'Normal Working Day: No credit', ...['Off Day', 'Rest Day', 'Public Holiday'].map((d) => `${d}: 4h 00m = 0.50, 8h 00m = 1.00`)].join(''));
  });
});
