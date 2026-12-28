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
import { REPLACEMENT_CREDIT_SETTING_NAMES, type ReplacementCreditSettings } from '../lib/replacement-credit-settings';
import { REQUEST_SELECTION_AXES } from '../lib/replacement-request-selection';

const words = en.admin.replacementCreditConfig;
const COMPANY = '00000000-0000-4000-8000-0000000000c1';
const OPS = '00000000-0000-4000-8000-0000000000d1';
const STORED: ReplacementCreditSettings = {
  accrualBasis: 'hours_worked', extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 30, extendedGraceMinutes: 10,
  allowFirstScheduleEligible: false, expiryBasis: 'approval_date', expiryUnit: 'days', expiryDays: 90, expiryMonths: 3, expiryFixedDay: null, expiryFixedMonth: null, onExpiry: 'convert_to_pay',
  employeeRequestEnabled: true,
};
const FIELDS = REQUEST_SELECTION_AXES.map((name) => ({ name, label: name === 'departmentIds' ? 'Department' : name, options: name === 'departmentIds' ? [{ value: OPS, label: 'Operations' }] : [{ value: `${name}-1`, label: `${name} one` }] }));
type Requests = NonNullable<ReplacementCreditConfigurationProps['requests']>;
const REQUESTS: Requests = {
  selection: { source: 'saved', mode: 'criteria', criteria: { departmentIds: [OPS] }, namedCount: 0, filtersAndNamed: false, otherCompanyOnly: false, version: 'choice-1' },
  mayAsk: 18, active: 64, pendingRequests: 0, pendingCapped: false,
};
const propsOf = (over: Partial<ReplacementCreditConfigurationProps> = {}): ReplacementCreditConfigurationProps => ({
  title: 'Replacement Credit Configuration', description: null, map: null,
  company: { id: COMPANY, name: 'Fictional Trading' },
  companies: [{ id: COMPANY, name: 'Fictional Trading', inUse: true }, { id: 'second', name: 'Fictional Services', inUse: false }, { id: 'third', name: 'Fictional Foods', inUse: true }],
  inUse: true, settings: STORED, version: 'v1', requests: REQUESTS, filterFields: FIELDS, ...over,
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
/** The line under a number box. */
const under = (name: string) => document.getElementById(box(name).getAttribute('aria-describedby')!.split(' ').at(-1)!)!;
const status = () => screen.getByTestId('replacement-credit-status').textContent;
const isOpen = (section: string) => !screen.getByTestId(`replacement-credit-section-${section}`).querySelector<HTMLElement>('[id$="' + section + '"]')!.hidden;
const summary = (section: string) => screen.getByTestId(`replacement-credit-summary-${section}`).textContent;
/** What the last Save sent. */
const sent = () => actions.saveReplacementCreditSettingsAction.mock.calls.at(-1)![0] as { companyId: string; version: string; settings: ReplacementCreditSettings };

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  for (const f of Object.values(router)) f.mockReset();
  let n = 1;
  actions.saveReplacementCreditSettingsAction.mockImplementation(async () => ({ ok: true, version: `v${++n}`, warning: null }));
  actions.setReplacementCreditInUseAction.mockResolvedValue({ ok: true });
  actions.saveReplacementRequestSelectionAction.mockResolvedValue({ ok: true });
  actions.searchReplacementRequestSelectionAction.mockResolvedValue({ ok: true, value: { rows: [], more: false, matching: 18, matchingCapped: false, selected: 18 } });
  actions.listReplacementRequestEmployeesAction.mockResolvedValue({ ok: true, value: { rows: [], more: false } });
  actions.listReplacementCreditHistoryAction.mockResolvedValue({ ok: true, value: { entries: [], more: false } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('three sections, one Save', () => {
  it('shows a summary on each section, opens and closes them, and has nothing to save before an edit', async () => {
    render(tree());
    expect(['conversion', 'expiry', 'requests'].map(summary)).toEqual([
      '4 hours = 0.5 day, 8 hours = 1 day', '90 days from Approval Date, then paid out', 'On, 18 employees may ask',
    ]);
    expect(['conversion', 'expiry', 'requests'].map(isOpen)).toEqual([false, false, true]);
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
    fireEvent.click(box('allowFirstScheduleEligible'));
    expect(status()).toBe('1 unsaved change.');
    await press(button('Save'));
    expect(sent()).toEqual({ companyId: COMPANY, version: 'v1', settings: { ...STORED, allowFirstScheduleEligible: true } });
    expect(Object.keys(sent().settings).sort()).toEqual([...REPLACEMENT_CREDIT_SETTING_NAMES].sort());
    expect(status()).toBe(words.saved);
    // The page below the frame is drawn again; the frame is not.
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('every box reaches its own setting and no other', async () => {
    const edits: Partial<Record<keyof ReplacementCreditSettings, string | boolean>> = {
      accrualBasis: 'premium_equivalent', extendedHoursEnabled: false, extendedHalfDayMinutes: '3.5', extendedFullDayMinutes: '8.25', extendedBreakMinutes: '0.75',
      extendedGraceMinutes: '0', allowFirstScheduleEligible: true, expiryBasis: 'applied_date', expiryDays: '120', onExpiry: 'lapse', employeeRequestEnabled: false,
    };
    const minutes: Record<string, number> = { extendedHalfDayMinutes: 210, extendedFullDayMinutes: 495, extendedBreakMinutes: 45, extendedGraceMinutes: 0 };
    render(tree());
    for (const [name, value] of Object.entries(edits)) {
      if (typeof value === 'boolean') fireEvent.click(box(name));
      else type(name, value);
      await press(button('Save'));
      const expected = { ...sent().settings, [name]: minutes[name] ?? (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value) };
      expect(sent().settings, name).toEqual(expected);
      const unedited = REPLACEMENT_CREDIT_SETTING_NAMES.filter((k) => !(k in edits) || Object.keys(edits).indexOf(k) > Object.keys(edits).indexOf(name));
      for (const k of unedited) expect(sent().settings[k], `${name} left ${k} alone`).toBe(STORED[k]);
    }
  });

  it('Cancel puts back what is stored, and "08" is the same number as "8"', async () => {
    render(tree({ settings: { ...STORED, extendedGraceMinutes: 480 } }));
    for (const same of ['08', '8.0', '8.00']) {
      type('extendedGraceMinutes', same);
      expect(status(), same).toBe(words.noChanges);
    }
    type('extendedGraceMinutes', '0.25');
    fireEvent.click(box('employeeRequestEnabled'));
    expect(status()).toBe('2 unsaved changes.');
    await press(button('Cancel'));
    expect([box('extendedGraceMinutes').value, box('employeeRequestEnabled').checked, status()]).toEqual(['8', true, words.noChanges]);
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
  });
});

describe('lengths of time are in hours, and stored as whole minutes (29246f3d, revision 3)', () => {
  const HOURS = ['extendedHalfDayMinutes', 'extendedFullDayMinutes', 'extendedBreakMinutes', 'extendedGraceMinutes'] as const;

  it('draws the stored minutes as hours, names the unit in the box, and says what a part of an hour means', () => {
    render(tree());
    expect(HOURS.map((name) => box(name).value)).toEqual(['4', '8', '0.5', '0.17']);
    expect(HOURS.map((name) => under(name).textContent)).toEqual(['From 0.02 to 24', 'From 0.02 to 24', '0.5 hours is 30 minutes', '0.17 hours is 10 minutes']);
    const names = [en.admin.replacementLeave.extendedHalfDay, en.admin.replacementLeave.extendedFullDay, en.admin.replacementLeave.extendedBreak, en.admin.replacementLeave.extendedGrace];
    expect(names).toEqual(['Half day from', 'Full day from', 'Break after shift end', 'Grace period before counting']);
    for (const [i, name] of HOURS.entries()) {
      expect(screen.getByLabelText(names[i])).toBe(box(name));
      const [unit] = box(name).getAttribute('aria-describedby')!.split(' ');
      expect(document.getElementById(unit)!.textContent).toBe('hours');
    }
    type('extendedGraceMinutes', '1.25');
    expect(under('extendedGraceMinutes').textContent).toBe('1.25 hours is 75 minutes');
    type('extendedGraceMinutes', '1');
    expect(under('extendedGraceMinutes').textContent).toBe('From 0 to 24');
  });

  it.each([['0.01', 'range'], ['24.01', 'range'], ['4,5', 'hours'], ['1.234', 'hours'], ['', 'hours'], ['four', 'hours'], ['-1', 'hours']] as const)('"%s" is refused at the box, in words, and nothing is sent', async (typed, code) => {
    render(tree());
    type('extendedHalfDayMinutes', typed);
    await press(button('Save'));
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    expect([box('extendedHalfDayMinutes').getAttribute('aria-invalid'), under('extendedHalfDayMinutes').textContent, box('extendedHalfDayMinutes').value]).toEqual(['true', code === 'range' ? 'From 0.02 to 24' : words.limitsHours, typed]);
  });

  it('a box nobody touched sends the stored minutes, whatever they are, also after an earlier save on the same page', async () => {
    const odd = { extendedHalfDayMinutes: 239, extendedFullDayMinutes: 481, extendedBreakMinutes: 7, extendedGraceMinutes: 1 };
    render(tree({ settings: { ...STORED, ...odd } }));
    expect(HOURS.map((name) => box(name).value)).toEqual(['3.98', '8.02', '0.12', '0.02']);
    type('expiryDays', '60');
    await press(button('Save'));
    expect(sent().settings).toEqual({ ...STORED, ...odd, expiryDays: 60 });
    type('extendedBreakMinutes', '0.2');
    await press(button('Save'));
    expect(sent().settings).toEqual({ ...STORED, ...odd, expiryDays: 60, extendedBreakMinutes: 12 });
    type('onExpiry', 'lapse');
    await press(button('Save'));
    expect(sent().settings).toEqual({ ...STORED, ...odd, expiryDays: 60, extendedBreakMinutes: 12, onExpiry: 'lapse' });
  });

  it('the line under a box always keeps the room of the longest thing it can say', () => {
    render(tree());
    for (const name of HOURS) {
      const line = under(name);
      const room = line.parentElement!.querySelector('[aria-hidden]')!;
      expect(room.className, name).toContain('invisible');
      const longest = room.textContent!.length;
      for (const typed of ['4', '7.25', '23.98', '99', 'x', '0']) {
        type(name, typed);
        expect(under(name).textContent!.length, `${name} ${typed}`).toBeLessThanOrEqual(longest);
        expect(line.parentElement!.querySelector('[aria-hidden]')!.textContent, `${name} ${typed}`).toHaveLength(longest);
      }
    }
  });
});

describe('Credit Expiry: each credit ends on its own date (29246f3d, revision 3)', () => {
  it('says so, names the choice that ends every credit at year end, and asks nothing about carry forward', () => {
    render(tree());
    expect(screen.getByTestId('replacement-credit-own-date').textContent).toBe('Each credit ends on its own expiry date. To end every credit at year end, choose Fixed calendar date and 31 December.');
    expect(document.querySelector('[name="carryForwardAtYearEnd"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/carry|carried|lapse/i);
    expect([...box<HTMLSelectElement>('onExpiry').options].map((o) => [o.value, o.textContent])).toEqual([['convert_to_pay', 'Convert to pay'], ['lapse', 'Forfeited']]);
    expect(screen.getByLabelText('If not used by then')).toBe(box('onExpiry'));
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
    expect(summary('expiry')).toBe('Next 31 December from Overtime Date, then forfeited');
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
    type('extendedFullDayMinutes', '4');
    fireEvent.click(box('allowFirstScheduleEligible'));
    await press(button('Save'));
    expect(actions.saveReplacementCreditSettingsAction).not.toHaveBeenCalled();
    expect(isOpen('conversion')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(box('extendedFullDayMinutes')));
    expect(box('extendedFullDayMinutes').getAttribute('aria-invalid')).toBe('true');
    const limits = under('extendedFullDayMinutes');
    expect(limits.textContent).toBe(words.limitsOrder);
    expect(within(screen.getByTestId('replacement-credit-note')).getByText(words.errorCheckBoxes)).toBeTruthy();
    expect([box('extendedFullDayMinutes').value, box('allowFirstScheduleEligible').checked, status()]).toEqual(['4', true, '2 unsaved changes.']);
    // Correcting the box takes its message away; the other edit is still there and both are saved.
    type('extendedFullDayMinutes', '5');
    expect([limits.textContent, screen.queryByTestId('replacement-credit-note')]).toEqual(['From 0.02 to 24', null]);
    await press(button('Save'));
    expect(sent().settings).toMatchObject({ extendedFullDayMinutes: 300, allowFirstScheduleEligible: true });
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

  it('a warning with an accepted save stays until it is closed', async () => {
    actions.saveReplacementCreditSettingsAction.mockResolvedValue({ ok: true, version: 'v2', warning: 'Check the conversion with your adviser.' });
    render(tree());
    fireEvent.change(box<HTMLSelectElement>('accrualBasis'), { target: { value: 'premium_equivalent' } });
    await press(button('Save'));
    expect(within(screen.getByTestId('replacement-credit-note')).getByText('Check the conversion with your adviser.')).toBeTruthy();
    expect(status()).toBe(words.saved);
    await press(screen.getByRole('button', { name: words.closeNote }));
    expect(screen.queryByTestId('replacement-credit-note')).toBeNull();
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
    expect([box('expiryDays').value, box('extendedGraceMinutes').value, status()]).toEqual(['60', '0.33', '1 unsaved change.']);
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
    type('extendedGraceMinutes', '0.25');
    expect(button('Save').disabled, 'a second save on the same version would be refused').toBe(true);
    await act(async () => { finish({ ok: true, version: 'v2', warning: null }); });
    expect([box('expiryDays').value, box('extendedGraceMinutes').value, status()]).toEqual(['60', '0.25', '1 unsaved change.']);
  });

  it('another company opens with Show, and asks first while something is unsaved', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(tree());
    const list = within(screen.getByTestId('replacement-credit-company'));
    const trigger = () => list.getByRole('button', { name: en.admin.replacementLeave.companyFilterLabel });
    expect(trigger().textContent).toBe('Fictional Trading');
    const pick = () => {
      fireEvent.click(trigger());
      fireEvent.click(list.getByRole('checkbox', { name: /Fictional Trading/ }));
      fireEvent.click(list.getByRole('checkbox', { name: /Fictional Services/ }));
      fireEvent.click(list.getByRole('button', { name: words.companyShow }));
    };
    type('expiryDays', '60');
    pick();
    expect([confirm.mock.calls, router.push.mock.calls]).toEqual([[[words.leaveUnsaved]], []]);
    expect(trigger().textContent, 'HR stayed, so the list says what is open').toBe('Fictional Trading');
    confirm.mockReturnValue(true);
    pick();
    expect(router.push).toHaveBeenCalledWith('/admin/leave-config/leave-credit/rules?company=second', { scroll: false });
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

  it('is where a link that names it goes, once the section is on the page; any other address stays at the top (2af612d5)', () => {
    const went: string[] = [];
    const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value(this: Element) { went.push(this.id); } });
    try {
      for (const hash of ['', '#another-part', '#employee-request-permission']) {
        window.history.replaceState(null, '', `/admin/leave-config/leave-credit/rules${hash}`);
        render(tree());
        expect(went, hash).toEqual(hash === '#employee-request-permission' ? ['employee-request-permission'] : []);
        if (hash !== '#employee-request-permission') cleanup();
      }
      expect(document.getElementById('employee-request-permission')).toBe(screen.getByTestId('replacement-credit-section-requests'));
      // An edit does not move the page again.
      fireEvent.click(box('employeeRequestEnabled'));
      expect(went).toHaveLength(1);
    } finally {
      window.history.replaceState(null, '', '/');
      if (own) Object.defineProperty(Element.prototype, 'scrollIntoView', own);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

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
    ['a department that left the list', { source: 'saved', mode: 'criteria', criteria: { departmentIds: ['gone'] } }, 'Everyone matching: 1 entry no longer listed', null],
    ['entries that left the list beside one that did not', { source: 'saved', mode: 'criteria', criteria: { departmentIds: ['gone', OPS, 'old'], gradeIds: ['a', 'b', 'c'] } }, 'Everyone matching: Operations, 2 entries no longer listed; 3 entries no longer listed', null],
  ] as const)('%s, in words, with a note only where the panel cannot hold the older choice', async (_name, selection, text, note) => {
    render(tree({ requests: { ...REQUESTS, selection: { ...REQUESTS.selection, ...selection } as unknown as Requests['selection'] } }));
    expect(choice()).toBe(text);
    await press(screen.getByTestId('replacement-request-select'));
    const shown = screen.queryByTestId('replacement-request-earlier-note');
    if (note) expect(shown!.textContent).toMatch(note);
    else expect(shown).toBeNull();
    expect(actions.saveReplacementRequestSelectionAction).not.toHaveBeenCalled();
  });

  it('says once how many entries are no longer listed, although the page offers each of them in the panel', () => {
    // As the page sends them: every value the saved choice holds has an option, the ones that left their list included.
    const gone = Array.from({ length: 54 }, (_, n) => `gone-${n}`);
    const filterFields = FIELDS.map((f) => (f.name === 'departmentIds' ? { ...f, options: [...f.options, ...gone.map((value) => ({ value, label: words.noLongerListed, left: true as const }))] } : f));
    render(tree({ filterFields, requests: { ...REQUESTS, selection: { ...REQUESTS.selection, criteria: { departmentIds: [OPS, ...gone] } } } }));
    expect(choice()).toBe('Everyone matching: Operations, 54 entries no longer listed');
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
        { id: '3', sequence: 30, at, by: 'Fictional Administrator', kind: 'settings', previousRecorded: true, selection: null, changes: [{ field: 'expiryDays', from: 90, to: 60 }, { field: 'extendedGraceMinutes', from: 239, to: 60 }, { field: 'carryForwardAtYearEnd', from: true, to: false }, { field: 'onExpiry', from: 'convert_to_pay', to: 'lapse' }, { field: 'autoAccrueOnApproval', from: false, to: true }] },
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
      [label.extendedGrace, '3.98 hours', '1 hour'],
      [label.carryForwardLabel, label.on, label.off],
      [label.onExpiry, label.expiryConvertToPay, 'Forfeited'],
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
