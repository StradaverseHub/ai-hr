/**
 * Board ea12f4c1 — ENTITLEMENT TYPE ON THE SCREEN, rendered: what HR sees and what one Save sends. Real components under the
 * shipping catalogues, with every missing message collected; the server is a stand-in.
 *
 *  §1 the choice on Basic Information: two choices, keyboard, what is asked before No Balance and what is sent;
 *  §2 a leave type that must stay Balance-Based;
 *  §3 Unpaid Leave on Leave Policy (d5444f97): one box, HR's own choice in both types;
 *  §4 "Who is eligible" is gone, and the saved conditions are read, not set.
 *
 * That choosing moves nothing, and the steps before and after a save, are measured in a browser:
 * test/leave-entitlement-type-ea12f4c1-rendered.test.ts.
 * What the server writes: test/leave-entitlement-type-ea12f4c1-db.test.ts. All names are invented.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const edge = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => createTranslator({ locale: edge.locale, messages: CATALOGUES[edge.locale as Locale] as unknown as typeof en, namespace: namespace as never }),
}));

import { SavedConditionsBox, SavedConditionsLine, savedConditions } from '../app/admin/leave-config/types/eligibility-conditions';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';

const ID = '0aaaaaaa-0000-4000-8000-0000000ea12f';
const NAME = 'Fictional Study Leave';
const W = en.admin.leaveConfigTypes, T = W.entitlementType, LEAVE = en.admin.leave;
type Check = ComponentProps<typeof LeaveTypeTabs>['checkNoBalanceAction'];

const typeData = (over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData => ({
  id: ID, name: NAME, code: 'FIC_STUDY', description: null, paid: true, requiresDocument: false, mandatoryAfterDays: null,
  allowedMimeTypes: null, maxDocBytes: 10 * 1024 * 1024, employeeRemarkRequired: false, hrRemarkRequired: false, backdatingLimitDays: null,
  maxDaysPerLeaveYear: null, maxDaysPeriod: null, maxConsecutiveDays: null, maxConsecutiveUnit: null, minAdvanceDays: null, minAdvanceDayType: null,
  customMessages: null, dayTypeInclusion: null, color: null, icon: null, leaveUnit: 'day', yearCycleOverride: 'c2c', role: null, counting: 'working_days',
  perDateApproval: false, allowNegativeBalance: false, maxNegativeBalance: null,
  allowUnpaidLeave: false, employeeCancelApproved: false, cancelNoticeDays: 0, cancelAutoApprove: false, cancelNotify: false,
  rules: {}, ...over,
});

function mount(over: Partial<LeaveTypeTabsData> = {}, extra: Partial<ComponentProps<typeof LeaveTypeTabs>> = {}, locale: Locale = 'en') {
  const errors: string[] = [];
  const save = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  const check = vi.fn<Check>(async () => ({ ok: true, employees: 0 }));
  const view = render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} timeZone="Asia/Kuala_Lumpur" onError={(e) => { errors.push(String((e as Error).message ?? e)); }}>
      <LeaveTypeTabs
        type={typeData(over)}
        sweep={{ leaveTypeName: NAME, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        updateTypeAction={() => {}}
        setTypeRulesAction={() => {}}
        saveTabAction={save}
        checkNoBalanceAction={check}
        {...extra}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors, save, check };
}
const field = () => within(screen.getByTestId('entitlement-type'));
const radio = (which: 'balance' | 'none') => field().getByRole('radio', { name: T[which] }) as HTMLInputElement;
const posted = (container: HTMLElement) => ['entitlementType', 'noBalanceEmployees'].map((name) => (container.querySelector(`input[type="hidden"][name="${name}"]`) as HTMLInputElement).value);
const saveButton = () => screen.getByRole('button', { name: LEAVE.save }) as HTMLButtonElement;
const sent = (save: ReturnType<typeof mount>['save']) => save.mock.calls.map(([input]) => input.cards.map((card) => ('entries' in card ? Object.fromEntries(card.entries) : {})));

afterEach(() => { cleanup(); edge.locale = 'en'; });

describe('§1 the choice', () => {
  it('two choices with what each means; the stored one is chosen and nothing is asked or changed', () => {
    const { view, check, errors } = mount();
    expect(field().getByText('Entitlement Type')).toBeVisible();
    expect(field().getAllByRole('radio').map((r) => [r.getAttribute('value'), (r as HTMLInputElement).checked])).toEqual([['balance', true], ['none', false]]);
    expect(radio('balance')).toHaveAccessibleDescription('Employees are given days, and each application uses them.');
    expect(radio('none')).toHaveAccessibleDescription('No days are given, and no balance is checked.');
    expect(posted(view.container)).toEqual(['balance', '']);
    expect(saveButton()).toBeDisabled();
    expect(check).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });

  it.each([
    ['not ticked', {}, 'Every day of Fictional Study Leave will be paid, and no balance is checked.'],
    ['ticked', { allowUnpaidLeave: true }, 'Every day of Fictional Study Leave will be unpaid.'],
    ['an older unpaid type', { paid: false }, 'Every day of Fictional Study Leave will be unpaid.'],
  ] as [string, Partial<LeaveTypeTabsData>, string][])('No Balance with no days held, Allow Unpaid Leave %s: "Save changes?" says paid or unpaid, and one Save sends it with the name and code', async (_name, stored, words) => {
    const user = userEvent.setup();
    const { view, save, check } = mount(stored);
    await user.click(radio('none'));
    expect(radio('none').checked).toBe(true);
    expect(check).toHaveBeenCalledExactlyOnceWith(ID);
    expect(posted(view.container)).toEqual(['none', '']);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    const question = within(await screen.findByRole('alertdialog', { name: LEAVE.saveConfirmTitle }));
    expect(question.getByText(words)).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    await user.click(question.getByRole('button', { name: LEAVE.saveConfirmConfirm }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(sent(save)).toEqual([[expect.objectContaining({ id: ID, identity: '1', code: 'FIC_STUDY', name: NAME, entitlementType: 'none', noBalanceEmployees: '' })]]);
  });

  it('by keyboard: an arrow chooses the other one, and back to the stored one leaves nothing to save', async () => {
    const user = userEvent.setup();
    const { check } = mount();
    radio('balance').focus();
    await user.keyboard('{ArrowDown}');
    expect(radio('none')).toHaveFocus();
    expect(radio('none').checked).toBe(true);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.keyboard('{ArrowUp}');
    expect(radio('balance')).toHaveFocus();
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(check, 'going back asks nothing').toHaveBeenCalledTimes(1);
  });

  it('employees hold days: HR reads how many, and only the confirmed number is sent; Cancel puts the choice back', async () => {
    const user = userEvent.setup();
    const check = vi.fn<Check>(async () => ({ ok: true, employees: 12 }));
    const { view, save } = mount({}, { checkNoBalanceAction: check });
    await user.click(radio('none'));
    let dialog = within(await screen.findByRole('alertdialog', { name: T.confirmTitle }));
    expect(dialog.getByText(`12 employees still have a balance of ${NAME}. The days stay on record, but applications no longer use them.`)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: en.components.confirmSubmit.cancel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(radio('balance').checked).toBe(true);
    expect(radio('balance')).toHaveFocus();
    expect(posted(view.container)).toEqual(['balance', '']);
    await waitFor(() => expect(saveButton()).toBeDisabled());

    await user.click(radio('none'));
    dialog = within(await screen.findByRole('alertdialog', { name: T.confirmTitle }));
    await user.click(dialog.getByRole('button', { name: T.confirmButton }));
    await waitFor(() => expect(posted(view.container)).toEqual(['none', '12']));
    expect(radio('none')).toHaveFocus();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await user.click(within(await screen.findByRole('alertdialog', { name: LEAVE.saveConfirmTitle })).getByRole('button', { name: LEAVE.saveConfirmConfirm }));
    await waitFor(() => expect(sent(save)).toEqual([[expect.objectContaining({ entitlementType: 'none', noBalanceEmployees: '12' })]]));
  });

  it.each([
    ['refused by the server', async () => ({ ok: false as const, error: T.refused.balance_used.replace('{names}', 'Fictional Marriage Leave') }), 'Other leave types take their days from this one: Fictional Marriage Leave. While they do, it must keep its balance.'],
    ['the server cannot be reached', async () => { throw new Error('offline'); }, T.checkFailed],
  ] as [string, Check, string][])('%s: the reason is said and the choice goes back', async (_name, check, reason) => {
    const user = userEvent.setup();
    const { view } = mount({}, { checkNoBalanceAction: check });
    await user.click(radio('none'));
    const dialog = within(await screen.findByRole('alertdialog', { name: T.refusedTitle }));
    expect(dialog.getByText(reason)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: T.close }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(radio('balance').checked).toBe(true);
    expect(posted(view.container)).toEqual(['balance', '']);
  });

  it('an answer that arrives after HR chose again is dropped', async () => {
    const user = userEvent.setup();
    let answer: (value: Awaited<ReturnType<Check>>) => void = () => {};
    const { view } = mount({}, { checkNoBalanceAction: () => new Promise((resolve) => { answer = resolve; }) });
    await user.click(radio('none'));
    await user.click(radio('balance'));
    answer({ ok: true, employees: 12 });
    await new Promise((done) => { setTimeout(done, 20); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(posted(view.container)).toEqual(['balance', '']);
  });

  it.each([
    [{ paid: false }, 'Only the days above the balance of Fictional Study Leave will be unpaid.'],
    [{ paid: true }, 'Fictional Study Leave will be paid leave, and each application uses the balance.'],
  ])('a No Balance type goes back to Balance-Based without a question about days, and HR reads what it will be: %o', async (stored, words) => {
    const user = userEvent.setup();
    const { view, check } = mount({ entitlementType: 'none', ...stored });
    expect(radio('none').checked).toBe(true);
    await user.click(radio('balance'));
    expect(check).not.toHaveBeenCalled();
    expect(posted(view.container)).toEqual(['balance', '']);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    expect(within(await screen.findByRole('alertdialog', { name: LEAVE.saveConfirmTitle })).getByText(words)).toBeVisible();
  });

  it.each(LOCALES)('%s: every word is there', (locale) => {
    const words = CATALOGUES[locale].admin.leaveConfigTypes.entitlementType as typeof T;
    const { errors } = mount({ noBalanceRefused: words.refused.statutory }, {}, locale);
    for (const text of [words.title, words.balance, words.none, words.balanceHelp, words.noneHelp, words.refused.statutory]) expect(field().getByText(text), text).toBeVisible();
    expect(errors).toEqual([]);
  });
});

describe('§2 a leave type that must stay Balance-Based', () => {
  it('No Balance is greyed out, with the reason in words under the choices', async () => {
    const user = userEvent.setup();
    const { view, check } = mount({ noBalanceRefused: T.refused.statutory });
    expect(radio('none')).toBeDisabled();
    expect(radio('balance')).toBeEnabled();
    expect(screen.getByTestId('entitlement-type-refused')).toHaveTextContent('This leave type gives employees days, so it stays Balance-Based.');
    expect(screen.getByTestId('entitlement-type')).toHaveAccessibleDescription(T.refused.statutory);
    await user.click(radio('none'));
    expect(check).not.toHaveBeenCalled();
    expect(posted(view.container)).toEqual(['balance', '']);
  });
});

describe('§3 Unpaid Leave on Leave Policy', () => {
  const box = () => screen.getByRole('checkbox', { name: W.payrollItems.unpaidAllowLabel }) as HTMLInputElement;
  const values = (container: HTMLElement) => { const form = new FormData(container.querySelector('input[type="hidden"][name="allowUnpaidUnder"]')!.closest('form')!); return [form.get('allowUnpaidUnder'), form.get('allowUnpaid')]; };

  it.each([[false, 'yes'], [true, 'no']] as const)('No Balance, paid %s: the box is HR\'s own choice for every day, and nothing says it is always unpaid', async (paid, answer) => {
    const user = userEvent.setup();
    const { view, errors } = mount({ entitlementType: 'none', paid }, { view: 'policy' });
    expect(box().checked).toBe(!paid);
    expect(box()).toBeEnabled();
    expect(box()).toHaveAccessibleDescription('When ticked, every day is unpaid. When not ticked, every day is paid.');
    expect(view.container.textContent).not.toMatch(/always unpaid/i);
    expect(values(view.container)).toEqual(['none', answer]);
    await user.click(box());
    expect(values(view.container)).toEqual(['none', paid ? 'yes' : 'no']);
    expect(errors).toEqual([]);
  });

  it('Balance-Based: the box is HR\'s own choice, as before', async () => {
    const user = userEvent.setup();
    const { view } = mount({ paid: true }, { view: 'policy' });
    expect(box()).toBeEnabled();
    expect(box()).not.toBeChecked();
    expect(box()).toHaveAccessibleDescription('When ticked, the days above the balance are unpaid.');
    expect(values(view.container)).toEqual(['balance', 'no']);
    await user.click(box());
    expect(values(view.container)).toEqual(['balance', 'yes']);
  });
});

describe('§4 who is eligible', () => {
  const SAVED = { eligibility: { gender: ['female'], maritalStatus: ['married'], minServiceMonths: 6 }, probationEligibility: 'confirmed_only' };
  const draw = async (node: Promise<ReactNode>) => render(<>{await node}</>);

  it.each(['balance', 'none'] as const)('%s: no part of the page sets it, and no card would send it', (entitlementType) => {
    const { view } = mount({ entitlementType });
    expect(view.container.querySelectorAll('[name="eligibility"], [name="gender"], [name="maritalStatus"], [name="minServiceMonths"], [name="probation"]')).toHaveLength(0);
    expect(view.container.textContent).not.toMatch(/who is eligible/i);
  });

  it('the page says who sees the leave type: everybody, or those who meet the conditions it lists', () => {
    const note = () => screen.getByTestId('employee-access-note').textContent;
    mount();
    expect(note()).toBe(W.employeeAccessNote);
    cleanup();
    mount({ entitlementType: 'none' });
    expect(note()).toBe('Every employee can see and apply for this leave type.');
    cleanup();
    mount({ entitlementType: 'none' }, { conditionsLine: <p data-testid="line">Gender: Female</p> });
    expect(note()).toBe(W.employeeAccessNoteConditions);
    expect(screen.getByTestId('line')).toBeVisible();
  });

  it('the box on Entitlement Table names every saved condition and offers nothing to change', async () => {
    const conditions = await savedConditions(SAVED, {});
    await draw(SavedConditionsBox({ conditions }));
    const box = screen.getByTestId('saved-conditions');
    expect(within(box).getByRole('heading', { name: 'Already set on this leave type' })).toBeVisible();
    for (const words of ['Gender: Female', 'Marital status: Married', 'Minimum service: 6 months']) expect(box, words).toHaveTextContent(words);
    expect(box).toHaveTextContent('These conditions still decide who may take this leave. They can no longer be changed on screen.');
    expect(box.querySelectorAll('button, input, select, a')).toHaveLength(0);
    cleanup();
    await draw(SavedConditionsBox({ conditions, resting: true }));
    expect(screen.getByTestId('saved-conditions')).toHaveTextContent(en.admin.followReplacementCredit.conditionsNotUsed);
    cleanup();
    await draw(SavedConditionsLine({ conditions }));
    expect(screen.getByTestId('saved-conditions-line')).toHaveTextContent(/^Already set on this leave type: Gender: Female · Marital status: Married · Minimum service: 6 months/);
  });

  it('a leave type without conditions shows neither', async () => {
    for (const type of [{ eligibility: null, probationEligibility: null }, { eligibility: {}, probationEligibility: null }]) {
      const conditions = await savedConditions(type, {});
      expect(conditions).toEqual([]);
      expect(await SavedConditionsBox({ conditions })).toBeNull();
      expect(await SavedConditionsLine({ conditions })).toBeNull();
    }
  });

  it.each(LOCALES)('%s: the conditions read in the reader\'s language', async (locale) => {
    edge.locale = locale;
    const conditions = await savedConditions(SAVED, {});
    await draw(SavedConditionsBox({ conditions }));
    const words = CATALOGUES[locale].admin;
    const box = screen.getByTestId('saved-conditions');
    for (const text of [words.entitlementTemplates.inheritedTitle, words.entitlementTemplates.inheritedMarital, words.leave.eligibilityMaritalMarried, words.entitlementTemplates.inheritedReadOnly]) expect(box, text).toHaveTextContent(text);
  });
});
