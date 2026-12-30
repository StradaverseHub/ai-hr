/**
 * d5444f97 · PAYROLL IMPACT'S PAY ITEMS, as HR uses them (app/admin/leave-config/types/payroll-impact-items.tsx):
 *   · a long list is searched by name and by code, with the keyboard, and each choice reads "Name (CODE)";
 *   · Unpaid leave needs its pay item while it is ticked, whichever card of the tab is saved;
 *   · "When an employee resigns" is on Annual Leave only, and asks for both of its pay items once one is chosen;
 *   · revision 2: "Negative balance" is a section of its own on every leave type. It is optional and may be cleared. Where the
 *     balance cannot drop below zero it is greyed out with the reason and the way to Leave Policy, and stops nothing;
 *   · a pay item switched off since is named and has to be replaced;
 *   · nothing is sent while something is missing, and the message is at the field.
 * What the server accepts is pinned in test/leave-pay-items-d5444f97.test.ts. Six languages; fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { leaveTypeSectionHref } from '../lib/leave-configuration-tabs';
import { ENCASH, FOLLOWS_CREDIT, NEGATIVE, NOTHING_SAVED, OVERTAKEN, payItems, PayrollImpactTab, TYPE_ID, UNPAID } from './helpers/leave-pay-item-screens';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const T = en.admin.leaveConfigTypes.payrollItems;
const label = (item: { code: string; name: string }) => `${item.name} (${item.code})`;
const forUse = (use: keyof typeof T.use) => T.chooseFor.replace('{use}', T.use[use]);

afterEach(cleanup);

function mount(props: Omit<Parameters<typeof PayrollImpactTab>[0], 'saveTab'>, locale: Locale = 'en') {
  const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  const errors: string[] = [];
  render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => { errors.push(e.message); }}>
      <PayrollImpactTab {...props} saveTab={saveTab} />
    </NextIntlClientProvider>,
  );
  return { user: userEvent.setup(), saveTab, errors };
}
const field = (name: string) => screen.getByRole('button', { name });
const unpaidBox = () => screen.getByRole('checkbox', { name: en.admin.leave.unpaidLeaveLabel });
async function choose(user: ReturnType<typeof userEvent.setup>, name: string, search: string) {
  await user.click(field(name));
  await user.type(await screen.findByRole('combobox', { name: T.search }), search);
  await user.keyboard('{Enter}');
}
async function press(user: ReturnType<typeof userEvent.setup>, confirm = false) {
  const save = within(screen.getByTestId('tab-save-bar')).getByRole('button', { name: en.admin.leave.save });
  await waitFor(() => expect(save).toHaveProperty('disabled', false));
  await user.click(save);
  if (confirm) await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: en.admin.leave.saveConfirmConfirm }));
}
const sent = (saveTab: ReturnType<typeof mount>['saveTab']) => {
  expect(saveTab).toHaveBeenCalledTimes(1);
  const { cards, tab } = saveTab.mock.calls[0][0];
  expect(tab).toBe('payroll');
  return cards.map((card) => ({ kind: card.kind, ...('entries' in card ? Object.fromEntries(card.entries) : {}) }));
};

describe('d5444f97 · where the pay items are', () => {
  it.each(Object.keys(CATALOGUES) as Locale[])('%s: two choices for a resignation on Annual Leave only, and one for a negative balance on every leave type', (locale) => {
    const words = CATALOGUES[locale].admin.leaveConfigTypes.payrollItems;
    const { errors } = mount({ annual: true }, locale);
    const section = screen.getByTestId('payroll-resignation-section');
    expect(within(section).getByRole('heading', { name: words.resignTitle })).toBeTruthy();
    expect(section.textContent).toContain(words.resignHelp);
    for (const use of ['encashment', 'overtaken'] as const) {
      expect(within(section).getByRole('button', { name: words.use[use] }).textContent, 'nothing is filled in for HR').toBe(words.choose);
      expect(section.textContent).toContain(words.hint[use]);
      expect(within(section).getByTestId(`pay-item-${use}`).querySelector('label')?.textContent, 'needed').toBe(`${words.use[use]}*`);
    }
    expect(within(section).queryByTestId('pay-item-negative'), 'not a pay item of a resignation').toBeNull();
    const negative = () => screen.getByTestId('payroll-negative-section');
    const drawn = () => {
      expect(within(negative()).getByRole('heading', { name: words.negativeTitle })).toBeTruthy();
      expect(within(negative()).getByRole('button', { name: words.use.negative }).textContent).toBe(words.choose);
      expect(negative().querySelector('label')?.textContent, 'optional').toBe(words.use.negative);
      expect(negative().textContent).toContain(words.hint.negative);
    };
    drawn();
    expect(section.compareDocumentPosition(negative()) & Node.DOCUMENT_POSITION_FOLLOWING, 'after the resignation').toBeTruthy();
    expect(screen.queryByTestId('payroll-send-section'), 'Send to payroll module is gone').toBeNull();
    cleanup();
    errors.push(...mount({ annual: false }, locale).errors);
    expect(screen.queryByTestId('payroll-resignation-section')).toBeNull();
    expect(field(words.unpaidLabel)).toBeTruthy();
    drawn();
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it.each(Object.keys(CATALOGUES) as Locale[])('%s: where no negative balance is allowed the choice is greyed out, with the reason and the way to Leave Policy', (locale) => {
    const words = CATALOGUES[locale].admin.leaveConfigTypes.payrollItems;
    const greyed = (props: Omit<Parameters<typeof PayrollImpactTab>[0], 'saveTab' | 'annual'>, reason: string, link: boolean) => {
      const { errors } = mount({ annual: false, ...props }, locale);
      const section = screen.getByTestId('payroll-negative-section');
      const button = within(section).getByRole('button', { name: words.use.negative });
      expect(button).toHaveProperty('disabled', true);
      expect(button.textContent).toBe(words.notNeeded);
      expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent, 'the reason is read with the field').toContain(reason);
      expect(section.textContent, 'the reason stands in place of the hint').not.toContain(words.hint.negative);
      const links = within(section).queryAllByRole('link');
      expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual(link ? [[words.openLeavePolicy, leaveTypeSectionHref(TYPE_ID, 'balance')]] : []);
      expect(errors, errors.join('\n')).toEqual([]);
      cleanup();
    };
    greyed({ negative: false }, words.negativeNotAllowed, true);
    // A No Balance leave type has no Leave Policy step, whatever Allow Negative Balance was before it became one.
    greyed({ negative: true, noBalance: true, paid: false }, words.negativeNoBalance, false);
    // Replacement Leave that follows Replacement Credit: its Leave Policy does not have the setting.
    greyed({ negative: false, replacement: FOLLOWS_CREDIT }, words.negativeNotAllowed, false);
  });
});

describe('d5444f97 · Unpaid leave and its pay item', () => {
  it('is greyed out until the box is ticked; then a long list is searched by name or code with the keyboard, and both are sent as one card', async () => {
    const { user, saveTab } = mount({ annual: false });
    expect(field(T.unpaidLabel)).toHaveProperty('disabled', true);
    await user.click(unpaidBox());
    expect(field(T.unpaidLabel)).toHaveProperty('disabled', false);

    await user.click(field(T.unpaidLabel));
    const search = await screen.findByRole('combobox', { name: T.search });
    await user.type(search, 'upl');
    expect(screen.getAllByRole('option').map((o) => o.textContent), 'by code').toEqual([label(UNPAID)]);
    await user.clear(search);
    await user.type(search, 'deduction 07');
    expect(screen.getAllByRole('option').map((o) => o.textContent), 'by name').toEqual(['Fictional deduction 07 (D106)']);
    await user.clear(search);
    await user.type(search, 'encash');
    expect(screen.queryAllByRole('option'), 'an earning item is not offered').toHaveLength(0);
    await user.clear(search);
    await user.type(search, 'deduction 0');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(field(T.unpaidLabel).textContent, 'the second of nine, by the arrow key').toBe('Fictional deduction 02 (D101)');
    await choose(user, T.unpaidLabel, 'UPL');
    expect(field(T.unpaidLabel).textContent).toBe(label(UNPAID));

    await press(user, true);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'unpaidLeave', paidSetting: '1', unpaid: 'on', unpaidPayItemId: UNPAID.id }]));
  });

  it('ticked without a pay item: nothing is sent, the message is at the field and the field has the focus', async () => {
    const { user, saveTab } = mount({ annual: false });
    await user.click(unpaidBox());
    await press(user, true);
    const alert = await screen.findByText(forUse('unpaid'));
    expect(screen.getByTestId('pay-item-unpaid').contains(alert)).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(field(T.unpaidLabel)));
    expect(saveTab).not.toHaveBeenCalled();
    // Chosen: the words go, their line stays, and Save sends the card.
    await choose(user, T.unpaidLabel, 'UPL');
    expect(alert.getAttribute('aria-hidden')).toBe('true');
    expect(alert.isConnected).toBe(true);
    await press(user, true);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
  });

  it('a leave type already unpaid with no pay item is asked for one when another card of the tab is saved', async () => {
    const { user, saveTab } = mount({ annual: false, paid: false });
    expect(screen.queryByText(forUse('unpaid')), 'not before a save').toBeNull();
    await choose(user, T.use.negative, 'NEG_LV');
    await press(user);
    await screen.findByText(forUse('unpaid'));
    expect(saveTab).not.toHaveBeenCalled();
    await choose(user, T.unpaidLabel, 'UPL');
    await press(user);
    await waitFor(() => expect(sent(saveTab).map((card) => card.kind)).toEqual(['unpaidLeave', 'negativePayItem']));
  });
});

describe('d5444f97 · When an employee resigns', () => {
  it('one chosen: the one missing is named at its field and nothing is sent; both chosen, only the two are sent', async () => {
    const { user, saveTab } = mount({ annual: true });
    await choose(user, T.use.encashment, 'LV_ENC');
    await press(user);
    await screen.findByText(forUse('overtaken'));
    expect(screen.queryByText(forUse('encashment'))).toBeNull();
    expect(screen.queryByText(forUse('negative')), 'Negative Leave is not asked for').toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(field(T.use.overtaken)));
    expect(field(T.use.overtaken).getAttribute('aria-invalid')).toBe('true');
    expect(saveTab).not.toHaveBeenCalled();

    await choose(user, T.use.overtaken, 'OVR_LV');
    expect(field(T.use.negative).textContent, 'nothing is filled in from it').toBe(T.choose);
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toEqual([{ kind: 'resignationPayItems', encashmentPayItemId: ENCASH.id, overtakenPayItemId: OVERTAKEN.id }]));
  });

  it('never filled in: another card of the tab saves', async () => {
    const { user, saveTab } = mount({ annual: true });
    await choose(user, T.use.negative, 'NEG_LV');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toEqual([{ kind: 'negativePayItem', negativePayItemId: NEGATIVE.id }]));
  });

  it('a pay item switched off since is named and marked, stops no other card, and is replaced when the section is next saved', async () => {
    const saved = {
      ...NOTHING_SAVED, encashment: { ...ENCASH, active: true },
      overtaken: { id: '0fffffff-0000-4000-8000-0000d5444f97', code: 'OLD_OVR', name: 'Old overtaken leave', active: false },
    };
    const words = T.inactive.replace('{item}', label(saved.overtaken)).replace('{use}', T.use.overtaken);
    const first = mount({ annual: true, items: payItems(saved) });
    expect(field(T.use.overtaken).textContent).toBe(T.inactiveOption.replace('{item}', label(saved.overtaken)));
    expect(screen.getByText(words)).toBeTruthy();
    await choose(first.user, T.use.negative, 'NEG_LV');
    await press(first.user);
    await waitFor(() => expect(sent(first.saveTab).map((card) => card.kind)).toEqual(['negativePayItem']));
    cleanup();

    const { user, saveTab } = mount({ annual: true, items: payItems(saved) });
    await choose(user, T.use.encashment, 'E101');
    await press(user);
    await waitFor(() => expect(document.activeElement).toBe(field(T.use.overtaken)));
    expect(within(screen.getByTestId('pay-item-overtaken')).getByRole('alert').textContent).toBe(words);
    expect(saveTab).not.toHaveBeenCalled();
    await choose(user, T.use.overtaken, 'OVR_LV');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'resignationPayItems', overtakenPayItemId: OVERTAKEN.id }]));
  });
});

describe('d5444f97 · Negative balance', () => {
  const OLD = { id: '0fffffff-0000-4000-8000-0000d5444f98', code: 'OLD_NEG', name: 'Old negative leave' };
  const OLD_WORDS = T.inactive.replace('{item}', label(OLD)).replace('{use}', T.use.negative);

  it('a saved pay item is taken away again with the first row of the list; empty is no problem', async () => {
    const { user, saveTab } = mount({ annual: false, items: payItems({ negative: { ...NEGATIVE, active: true } }) });
    expect(field(T.use.negative).textContent).toBe(label(NEGATIVE));
    await user.click(field(T.use.negative));
    await screen.findByRole('combobox', { name: T.search });
    await user.click(screen.getByRole('option', { name: T.choose }));
    expect(field(T.use.negative).textContent).toBe(T.choose);
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toEqual([{ kind: 'negativePayItem', negativePayItemId: '' }]));
    expect(screen.queryByText(forUse('negative'))).toBeNull();
  });

  it('one switched off since is named and marked, stops no other card, and is replaced or cleared', async () => {
    const items = payItems({ negative: { ...OLD, active: false } });
    const first = mount({ annual: false, items });
    expect(field(T.use.negative).textContent).toBe(T.inactiveOption.replace('{item}', label(OLD)));
    expect(screen.getByText(OLD_WORDS)).toBeTruthy();
    await first.user.click(unpaidBox());
    await choose(first.user, T.unpaidLabel, 'UPL');
    await press(first.user, true);
    await waitFor(() => expect(sent(first.saveTab).map((card) => card.kind)).toEqual(['unpaidLeave']));
    cleanup();

    const { user, saveTab } = mount({ annual: false, items });
    await choose(user, T.use.negative, 'NEG_LV');
    expect(screen.getByText(forUse('negative'), { ignore: false }).getAttribute('aria-hidden'), 'the line stays, its words go').toBe('true');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toEqual([{ kind: 'negativePayItem', negativePayItemId: NEGATIVE.id }]));
  });

  it('one saved before the leave type stopped allowing it stays named, greyed out, and stops nothing', async () => {
    for (const active of [true, false]) {
      const { user, saveTab } = mount({ annual: true, negative: false, items: payItems({ negative: { ...OLD, active } }) });
      expect(field(T.use.negative)).toHaveProperty('disabled', true);
      expect(field(T.use.negative).textContent).toBe(active ? label(OLD) : T.inactiveOption.replace('{item}', label(OLD)));
      expect(screen.queryByText(OLD_WORDS), 'HR is not asked to choose another').toBeNull();
      await choose(user, T.use.encashment, 'LV_ENC');
      await choose(user, T.use.overtaken, 'OVR_LV');
      await press(user);
      await waitFor(() => expect(sent(saveTab)).toEqual([{ kind: 'resignationPayItems', encashmentPayItemId: ENCASH.id, overtakenPayItemId: OVERTAKEN.id }]));
      cleanup();
    }
  });
});
