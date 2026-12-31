/**
 * d5444f97 · THE PAY ITEMS ON LEAVE POLICY, as HR uses them (app/admin/leave-config/types/pay-item-cards.tsx):
 *   · Unpaid Leave: "This leave type is unpaid" and "Allow Unpaid Leave when the balance is not enough", and the pay item while
 *     either is ticked, all in one card. It is asked for when that card is saved. A leave type saved without one says so and holds
 *     no other setting back;
 *   · Negative Balance: allowed, the maximum and the optional pay item in one card;
 *   · "When an employee resigns" is on Annual Leave only, and asks for both of its pay items once one is chosen;
 *   · a No Balance leave type has Unpaid Leave alone, ticked and locked;
 *   · a long list is searched by name and by code, with the keyboard, and each choice reads "Name (CODE)";
 *   · what belongs to a choice that is off is hidden, posts nothing, and is there again when the choice is switched back;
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
import { leaveWorkspaceSectionId } from '../lib/leave-configuration-tabs';
import { ENCASH, FOLLOWS_CREDIT, NEGATIVE, NOTHING_SAVED, OVERTAKEN, payItems, LeavePolicyTab, TYPE_ID, UNPAID } from './helpers/leave-pay-item-screens';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const T = en.admin.leaveConfigTypes.payrollItems;
const label = (item: { code: string; name: string }) => `${item.name} (${item.code})`;
const forUse = (use: keyof typeof T.use) => T.chooseFor.replace('{use}', T.use[use]);

afterEach(cleanup);

function mount(props: Omit<Parameters<typeof LeavePolicyTab>[0], 'saveTab'>, locale: Locale = 'en') {
  const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  const errors: string[] = [];
  render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => { errors.push(e.message); }}>
      <LeavePolicyTab {...props} saveTab={saveTab} />
    </NextIntlClientProvider>,
  );
  return { user: userEvent.setup(), saveTab, errors };
}
const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const unpaidBox = () => box(T.unpaidTypeLabel);
const allowBox = () => box(T.unpaidAllowLabel);
const negativeBox = () => box(en.admin.leave.negativeBalanceHelp);
/** The Pay item of one setting: both Unpaid Leave and Negative Balance call theirs "Pay item". */
const itemOf = (use: string) => within(screen.getByTestId(`pay-item-${use}`)).getByRole('button');
/** What the open list offers. The page has other lists (Entitlement Rounding), whose choices are options too. */
const offered = () => within(screen.getByRole('listbox')).queryAllByRole('option').map((o) => o.textContent);
const shown = (use: string) => screen.queryByTestId(`pay-item-${use}`)?.closest('[hidden]') === null;
async function choose(user: ReturnType<typeof userEvent.setup>, use: string, search: string) {
  await user.click(itemOf(use));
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
  expect(tab).toBe('policy');
  return cards.map((card) => ({ kind: card.kind, ...('entries' in card ? Object.fromEntries(card.entries) : {}) }));
};

describe('d5444f97 · where the pay items are', () => {
  const LANGUAGES = Object.keys(CATALOGUES) as Locale[];
  it.each(LANGUAGES)('%s: Unpaid Leave and Negative Balance on every leave type, the two for a resignation on Annual Leave only, in that order', (locale) => {
    const words = CATALOGUES[locale].admin.leaveConfigTypes.payrollItems;
    const leave = CATALOGUES[locale].admin.leave;
    for (const annual of [true, false]) {
      const { errors } = mount({ annual, paid: false, negative: true }, locale);
      const balance = screen.getByTestId('policy-balance');
      expect([...balance.children].map((el) => el.getAttribute('data-testid'))).toEqual(['policy-negative-balance', 'policy-unpaid-leave', ...(annual ? ['policy-resignation'] : [])]);
      const negative = within(screen.getByTestId('policy-negative-balance')), unpaid = within(screen.getByTestId('policy-unpaid-leave'));
      expect(negative.getByRole('heading', { name: leave.negativeBalanceSectionTitle })).toBeTruthy();
      expect(unpaid.getByRole('heading', { name: words.use.unpaid })).toBeTruthy();
      expect(unpaid.getAllByRole('checkbox').map((el) => el.closest('label')?.textContent)).toEqual([words.unpaidTypeLabel, words.unpaidAllowLabel]);
      for (const [use, hint] of [['unpaid', words.unpaidHint], ['negative', words.hint.negative]] as const) {
        const item = screen.getByTestId(`pay-item-${use}`);
        expect(item.querySelector('label')?.textContent, 'the one for a negative balance is optional').toBe(use === 'negative' ? words.payItemLabel : `${words.payItemLabel}*`);
        expect(itemOf(use).textContent, 'nothing is filled in for HR').toBe(words.choose);
        expect(item.textContent).toContain(hint);
      }
      if (annual) {
        const section = screen.getByTestId('policy-resignation');
        expect(within(section).getByRole('heading', { name: words.resignTitle })).toBeTruthy();
        expect(section.textContent).toContain(words.resignHelp);
        expect(section.id, 'the draft payroll links here').toBe(leaveWorkspaceSectionId('resignation', TYPE_ID));
        for (const use of ['encashment', 'overtaken'] as const) {
          expect(within(section).getByRole('button', { name: words.use[use] }).textContent).toBe(words.choose);
          expect(section.textContent).toContain(words.hint[use]);
          expect(within(section).getByTestId(`pay-item-${use}`).querySelector('label')?.textContent, 'needed').toBe(`${words.use[use]}*`);
        }
      }
      expect(errors, errors.join('\n')).toEqual([]);
      cleanup();
    }
  });

  it.each(LANGUAGES)('%s: a No Balance leave type has Unpaid Leave alone, ticked and locked with the reason, and is asked for its pay item', (locale) => {
    const words = CATALOGUES[locale].admin.leaveConfigTypes;
    // Whatever Allow Negative Balance and Allow Unpaid Leave were before it became one.
    const { errors } = mount({ annual: false, noBalance: true, paid: false, negative: true, allowUnpaid: true }, locale);
    for (const id of ['step1-leave-cycle', 'policy-earning', 'policy-negative-balance', 'policy-resignation']) expect(screen.queryByTestId(id), id).toBeNull();
    const section = within(screen.getByTestId('policy-unpaid-leave'));
    const ticks = section.getAllByRole<HTMLInputElement>('checkbox');
    expect(ticks.map((tick) => [tick.closest('label')?.textContent, tick.checked, tick.disabled]), 'there is no balance to be short of').toEqual([[words.payrollItems.unpaidTypeLabel, true, true]]);
    expect(document.getElementById(ticks[0].getAttribute('aria-describedby')!)?.textContent).toBe(words.entitlementType.alwaysUnpaid);
    expect(section.getByText(words.payrollItems.chooseFor.replace('{use}', words.payrollItems.use.unpaid))).toBeTruthy();
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('Replacement Leave that follows Replacement Credit has no negative balance, and Unpaid Leave stays', () => {
    mount({ annual: false, replacement: FOLLOWS_CREDIT });
    expect(screen.queryByTestId('policy-negative-balance')).toBeNull();
    expect(unpaidBox().checked).toBe(false);
  });

  it('a pay item shows only while its setting is on, and is there again, as chosen, when the setting is switched back', async () => {
    const { user } = mount({ annual: false });
    expect([shown('unpaid'), shown('negative')]).toEqual([false, false]);
    expect(screen.queryByRole('button', { name: T.payItemLabel })).toBeNull();
    await user.click(allowBox());
    expect(shown('unpaid')).toBe(true);
    await choose(user, 'unpaid', 'UPL');
    await user.click(unpaidBox());
    await user.click(allowBox());
    expect(shown('unpaid'), 'one of the two is enough').toBe(true);
    await user.click(unpaidBox());
    expect(shown('unpaid')).toBe(false);
    await user.click(unpaidBox());
    expect(itemOf('unpaid').textContent).toBe(label(UNPAID));
    await user.click(negativeBox());
    expect([shown('unpaid'), shown('negative')]).toEqual([true, true]);
    expect(screen.getByRole('spinbutton', { name: en.admin.leave.maxNegativeBalanceLabel })).toBeTruthy();
  });
});

describe('d5444f97 · Unpaid Leave and its pay item', () => {
  it('a long list is searched by name or code with the keyboard, and the settings and the pay item are sent as one card', async () => {
    const { user, saveTab } = mount({ annual: false });
    await user.click(unpaidBox());
    await user.click(itemOf('unpaid'));
    const search = await screen.findByRole('combobox', { name: T.search });
    await user.type(search, 'upl');
    expect(offered(), 'by code').toEqual([label(UNPAID)]);
    await user.clear(search);
    await user.type(search, 'deduction 07');
    expect(offered(), 'by name').toEqual(['Fictional deduction 07 (D106)']);
    await user.clear(search);
    await user.type(search, 'encash');
    expect(offered(), 'an earning item is not offered').toEqual([]);
    await user.clear(search);
    await user.type(search, 'deduction 0');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(itemOf('unpaid').textContent, 'the second of nine, by the arrow key').toBe('Fictional deduction 02 (D101)');
    await choose(user, 'unpaid', 'UPL');
    expect(itemOf('unpaid').textContent).toBe(label(UNPAID));

    await press(user, true);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([
      { kind: 'unpaidLeave', paidSetting: '1', unpaid: 'on', allowUpl: '1', allowUnpaidLeaveValue: 'no', unpaidPayItemId: UNPAID.id },
    ]));
  });

  it('Allow Unpaid Leave alone needs the pay item too, and asks no "Save changes?"', async () => {
    const { user, saveTab } = mount({ annual: false });
    await user.click(allowBox());
    await press(user);
    expect(await screen.findByText(forUse('unpaid'))).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(saveTab).not.toHaveBeenCalled();
    await choose(user, 'unpaid', 'UPL');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toHaveLength(1));
    const [card] = sent(saveTab);
    expect(card).toMatchObject({ kind: 'unpaidLeave', paidSetting: '1', allowUpl: '1', allowUnpaidLeaveValue: 'yes', unpaidPayItemId: UNPAID.id });
    expect(card, 'the leave type itself stays paid').not.toHaveProperty('unpaid');
  });

  it('ticked without a pay item: nothing is sent, the message is at the field and the field has the focus', async () => {
    const { user, saveTab } = mount({ annual: false });
    await user.click(unpaidBox());
    await press(user, true);
    const alert = await screen.findByText(forUse('unpaid'));
    expect(screen.getByTestId('pay-item-unpaid').contains(alert)).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(itemOf('unpaid')));
    expect(itemOf('unpaid').getAttribute('aria-invalid')).toBe('true');
    expect(saveTab).not.toHaveBeenCalled();
    // Chosen: the words go, their line stays, and Save sends the card.
    await choose(user, 'unpaid', 'UPL');
    expect(alert.getAttribute('aria-hidden')).toBe('true');
    expect(alert.isConnected).toBe(true);
    await press(user, true);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
  });

  it.each([['unpaid', { paid: false }], ['allowed', { allowUnpaid: true }]] as const)('a leave type saved as %s with no pay item shows a reminder, which holds no other setting back', async (_, stored) => {
    const first = mount({ annual: false, ...stored });
    const reminder = screen.getByText(forUse('unpaid'));
    expect(reminder.getAttribute('role'), 'a reminder, not a refusal').toBeNull();
    expect(itemOf('unpaid').getAttribute('aria-invalid')).not.toBe('true');
    await first.user.click(negativeBox());
    await first.user.type(screen.getByRole('spinbutton', { name: en.admin.leave.maxNegativeBalanceLabel }), '2');
    await press(first.user);
    await waitFor(() => expect(sent(first.saveTab).map((card) => card.kind)).toEqual(['negativeBalance']));
    cleanup();

    // Changing Unpaid Leave itself does ask for it. Switching both off does not: then there is nothing to name.
    const { user, saveTab } = mount({ annual: false, ...stored });
    await user.click('paid' in stored ? allowBox() : unpaidBox());
    await press(user, !('paid' in stored));
    await waitFor(() => expect(screen.getByText(forUse('unpaid')).getAttribute('role')).toBe('alert'));
    expect(saveTab).not.toHaveBeenCalled();
    await user.click('paid' in stored ? allowBox() : unpaidBox());
    await user.click('paid' in stored ? unpaidBox() : allowBox());
    await press(user, 'paid' in stored);
    await waitFor(() => expect(sent(saveTab)).toHaveLength(1));
    expect(sent(saveTab)[0], 'a pay item that is not on the page is not posted').not.toHaveProperty('unpaidPayItemId');
    expect(sent(saveTab)[0]).toMatchObject({ kind: 'unpaidLeave', allowUnpaidLeaveValue: 'no' });
  });
});

describe('d5444f97 · When an employee resigns', () => {
  it('one chosen: the one missing is named at its field and nothing is sent; both chosen, only the two are sent', async () => {
    const { user, saveTab } = mount({ annual: true, negative: true });
    await choose(user, 'encashment', 'LV_ENC');
    await press(user);
    await screen.findByText(forUse('overtaken'));
    expect(screen.queryByText(forUse('encashment'))).toBeNull();
    expect(screen.queryByText(forUse('negative')), 'the one for a negative balance is not asked for').toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(itemOf('overtaken')));
    expect(itemOf('overtaken').getAttribute('aria-invalid')).toBe('true');
    expect(saveTab).not.toHaveBeenCalled();

    await choose(user, 'overtaken', 'OVR_LV');
    expect(itemOf('negative').textContent, 'nothing is filled in from it').toBe(T.choose);
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toEqual([{ kind: 'resignationPayItems', encashmentPayItemId: ENCASH.id, overtakenPayItemId: OVERTAKEN.id }]));
  });

  it('a pay item switched off since is named and marked, stops no other card, and is replaced when the section is next saved', async () => {
    const saved = {
      ...NOTHING_SAVED, encashment: { ...ENCASH, active: true },
      overtaken: { id: '0fffffff-0000-4000-8000-0000d5444f97', code: 'OLD_OVR', name: 'Old overtaken leave', active: false },
    };
    const words = T.inactive.replace('{item}', label(saved.overtaken)).replace('{use}', T.use.overtaken);
    const first = mount({ annual: true, negative: true, items: payItems(saved) });
    expect(itemOf('overtaken').textContent).toBe(T.inactiveOption.replace('{item}', label(saved.overtaken)));
    expect(screen.getByText(words)).toBeTruthy();
    await choose(first.user, 'negative', 'NEG_LV');
    await press(first.user);
    await waitFor(() => expect(sent(first.saveTab).map((card) => card.kind)).toEqual(['negativeBalance']));
    cleanup();

    const { user, saveTab } = mount({ annual: true, items: payItems(saved) });
    await choose(user, 'encashment', 'E101');
    await press(user);
    await waitFor(() => expect(document.activeElement).toBe(itemOf('overtaken')));
    expect(within(screen.getByTestId('pay-item-overtaken')).getByRole('alert').textContent).toBe(words);
    expect(saveTab).not.toHaveBeenCalled();
    await choose(user, 'overtaken', 'OVR_LV');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'resignationPayItems', overtakenPayItemId: OVERTAKEN.id }]));
  });
});

describe('d5444f97 · Negative Balance', () => {
  const OLD = { id: '0fffffff-0000-4000-8000-0000d5444f98', code: 'OLD_NEG', name: 'Old negative leave' };
  const OLD_WORDS = T.inactive.replace('{item}', label(OLD)).replace('{use}', T.use.negative);
  const maximum = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: en.admin.leave.maxNegativeBalanceLabel });

  it('allowed, the maximum and the pay item are one card; the pay item may be left out', async () => {
    const first = mount({ annual: false });
    await first.user.click(negativeBox());
    await press(first.user);
    expect(first.saveTab, 'allowed without a maximum is refused at the field').not.toHaveBeenCalled();
    await first.user.type(maximum(), '2.5');
    await press(first.user);
    await waitFor(() => expect(sent(first.saveTab)).toMatchObject([
      { kind: 'negativeBalance', negativeBalance: '1', allowNegativeBalanceValue: 'yes', maxNegativeBalance: '2.5', negativePayItemId: '' },
    ]));
    expect(screen.queryByText(forUse('negative'))).toBeNull();
    cleanup();

    const { user, saveTab } = mount({ annual: false });
    await user.click(negativeBox());
    await user.type(maximum(), '2');
    await choose(user, 'negative', 'NEG_LV');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'negativeBalance', maxNegativeBalance: '2', negativePayItemId: NEGATIVE.id }]));
  });

  it('switched off: the maximum is cleared, and the pay item is not posted, so it stays as saved', async () => {
    const { user, saveTab } = mount({ annual: false, negative: true, items: payItems({ negative: { ...NEGATIVE, active: true } }) });
    await user.click(negativeBox());
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'negativeBalance', allowNegativeBalanceValue: 'no', maxNegativeBalance: '' }]));
    expect(sent(saveTab)[0]).not.toHaveProperty('negativePayItemId');
  });

  it('a saved pay item is taken away again with the first row of the list; empty is no problem', async () => {
    const { user, saveTab } = mount({ annual: false, negative: true, items: payItems({ negative: { ...NEGATIVE, active: true } }) });
    expect(itemOf('negative').textContent).toBe(label(NEGATIVE));
    await user.click(itemOf('negative'));
    await screen.findByRole('combobox', { name: T.search });
    await user.click(screen.getByRole('option', { name: T.choose }));
    expect(itemOf('negative').textContent).toBe(T.choose);
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'negativeBalance', maxNegativeBalance: '5.00', negativePayItemId: '' }]));
    expect(screen.queryByText(forUse('negative'))).toBeNull();
  });

  it('one switched off since is named and marked, stops no other card, and is replaced or cleared', async () => {
    const items = payItems({ negative: { ...OLD, active: false } });
    const first = mount({ annual: false, negative: true, items });
    expect(itemOf('negative').textContent).toBe(T.inactiveOption.replace('{item}', label(OLD)));
    expect(screen.getByText(OLD_WORDS)).toBeTruthy();
    await first.user.click(unpaidBox());
    await choose(first.user, 'unpaid', 'UPL');
    await press(first.user, true);
    await waitFor(() => expect(sent(first.saveTab).map((card) => card.kind)).toEqual(['unpaidLeave']));
    cleanup();

    const { user, saveTab } = mount({ annual: false, negative: true, items });
    await choose(user, 'negative', 'NEG_LV');
    expect(screen.getByText(forUse('negative'), { ignore: false }).getAttribute('aria-hidden'), 'the line stays, its words go').toBe('true');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'negativeBalance', negativePayItemId: NEGATIVE.id }]));
  });

  it('one saved before the leave type stopped allowing it is not on the page and stops nothing', async () => {
    const { user, saveTab } = mount({ annual: true, items: payItems({ negative: { ...OLD, active: false } }) });
    expect(shown('negative')).toBe(false);
    await choose(user, 'encashment', 'LV_ENC');
    await choose(user, 'overtaken', 'OVR_LV');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toEqual([{ kind: 'resignationPayItems', encashmentPayItemId: ENCASH.id, overtakenPayItemId: OVERTAKEN.id }]));
  });
});
