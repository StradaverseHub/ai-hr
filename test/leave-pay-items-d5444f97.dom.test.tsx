/**
 * d5444f97 · PAYROLL IMPACT'S PAY ITEMS, as HR uses them (app/admin/leave-config/types/payroll-impact-items.tsx):
 *   · a long list is searched by name and by code, with the keyboard, and each choice reads "Name (CODE)";
 *   · Unpaid leave needs its pay item while it is ticked (D2), whichever card of the tab is saved;
 *   · "When an employee resigns" is on Annual Leave only (D1), and asks for all three once one is chosen (D3);
 *   · the same pay item may be chosen twice (D4); a pay item switched off since is named and has to be replaced;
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
vi.mock('../app/admin/leave-config/types/approval-rules-actions', () => ({
  saveLeaveTypeApprovalRulesAction: vi.fn(),
  convertLeaveApprovalAssignmentsAction: vi.fn(),
  previewLeaveTypeApprovalAction: vi.fn(),
  searchLeaveRuleEmployeesAction: vi.fn(),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { ENCASH, NEGATIVE, NOTHING_SAVED, OVERTAKEN, payItems, PayrollImpactTab, UNPAID } from './helpers/leave-pay-item-screens';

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
const sendBox = () => screen.getByRole('checkbox', { name: en.admin.leave.sendToPayrollLabel });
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
  it.each(Object.keys(CATALOGUES) as Locale[])('%s: three choices on Annual Leave, none of them on another leave type', (locale) => {
    const words = CATALOGUES[locale].admin.leaveConfigTypes.payrollItems;
    const { errors } = mount({ annual: true }, locale);
    const section = screen.getByTestId('payroll-resignation-section');
    expect(within(section).getByRole('heading', { name: words.resignTitle })).toBeTruthy();
    expect(section.textContent).toContain(words.resignHelp);
    for (const use of ['encashment', 'overtaken', 'negative'] as const) {
      expect(within(section).getByRole('button', { name: words.use[use] }).textContent, 'nothing is filled in for HR').toBe(words.choose);
      expect(section.textContent).toContain(words.hint[use]);
    }
    cleanup();
    errors.push(...mount({ annual: false }, locale).errors);
    expect(screen.queryByTestId('payroll-resignation-section')).toBeNull();
    expect(field(words.unpaidLabel)).toBeTruthy();
    expect(errors, errors.join('\n')).toEqual([]);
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
    await user.click(sendBox());
    await press(user);
    await screen.findByText(forUse('unpaid'));
    expect(saveTab).not.toHaveBeenCalled();
    await choose(user, T.unpaidLabel, 'UPL');
    await press(user);
    await waitFor(() => expect(sent(saveTab).map((card) => card.kind)).toEqual(['unpaidLeave', 'type']));
  });
});

describe('d5444f97 · When an employee resigns', () => {
  it('one chosen: the two missing are named at their fields and nothing is sent; the same pay item may then be chosen twice', async () => {
    const { user, saveTab } = mount({ annual: true });
    await choose(user, T.use.encashment, 'LV_ENC');
    await press(user);
    await screen.findByText(forUse('overtaken'));
    expect(screen.getByText(forUse('negative'))).toBeTruthy();
    expect(screen.queryByText(forUse('encashment'))).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(field(T.use.overtaken)));
    expect(field(T.use.overtaken).getAttribute('aria-invalid')).toBe('true');
    expect(saveTab).not.toHaveBeenCalled();

    await choose(user, T.use.overtaken, 'NEG_LV');
    expect(field(T.use.negative).textContent, 'the second is not filled in from the first').toBe(T.choose);
    await choose(user, T.use.negative, 'NEG_LV');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toEqual([{
      kind: 'resignationPayItems', encashmentPayItemId: ENCASH.id, overtakenPayItemId: NEGATIVE.id, negativePayItemId: NEGATIVE.id,
    }]));
  });

  it('never filled in: another card of the tab saves', async () => {
    const { user, saveTab } = mount({ annual: true });
    await user.click(sendBox());
    await press(user);
    await waitFor(() => expect(sent(saveTab).map((card) => card.kind)).toEqual(['type']));
  });

  it('a pay item switched off since is named and marked, stops no other card, and is replaced when the section is next saved', async () => {
    const saved = {
      ...NOTHING_SAVED, encashment: { ...ENCASH, active: true }, overtaken: { ...OVERTAKEN, active: true },
      negative: { id: '0fffffff-0000-4000-8000-0000d5444f97', code: 'OLD_NEG', name: 'Old negative leave', active: false },
    };
    const words = T.inactive.replace('{item}', label(saved.negative)).replace('{use}', T.use.negative);
    const first = mount({ annual: true, items: payItems(saved) });
    expect(field(T.use.negative).textContent).toBe(T.inactiveOption.replace('{item}', label(saved.negative)));
    expect(screen.getByText(words)).toBeTruthy();
    await first.user.click(sendBox());
    await press(first.user);
    await waitFor(() => expect(sent(first.saveTab).map((card) => card.kind)).toEqual(['type']));
    cleanup();

    const { user, saveTab } = mount({ annual: true, items: payItems(saved) });
    await choose(user, T.use.overtaken, 'D101');
    await press(user);
    await waitFor(() => expect(document.activeElement).toBe(field(T.use.negative)));
    expect(within(screen.getByTestId('pay-item-negative')).getByRole('alert').textContent).toBe(words);
    expect(saveTab).not.toHaveBeenCalled();
    await choose(user, T.use.negative, 'NEG_LV');
    await press(user);
    await waitFor(() => expect(sent(saveTab)).toMatchObject([{ kind: 'resignationPayItems', negativePayItemId: NEGATIVE.id }]));
  });
});
