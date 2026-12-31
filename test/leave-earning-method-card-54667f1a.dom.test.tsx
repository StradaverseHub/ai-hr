/**
 * Board 54667f1a, part 1: THE EARNING METHOD CARD, on a leave type that is not Annual Leave. Rendered with the shipping catalogues.
 *
 *  §1 the three methods, each with its sentence, open to every leave type. Leave given up front is Yearly Accrual credited on the
 *     1st day of the year (revision 2: its second name, Full Entitlement, is gone), whatever of its three values is stored;
 *  §2 D1: where the days are not earned over a year, those that earn are greyed out, and the reason is behind the heading's "i";
 *  §3 D2: the warning and its tick, for the method it was given for, and nothing else;
 *  §4 a stored method that is not in use: held, named, and started only by a choice made here;
 *  §5 the keyboard; §6 six languages.
 *
 * What a page sends is compared with the literals the save reads (`setLeaveTypeRulesFieldsAction`). The figures and refusals of the
 * service are in test/leave-earning-settings-54667f1a-db.test.ts, what moves on the screen in the browser test of the same name.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, useTranslations } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { EarningMethodForm, type EarnedSweepFacts, type LeaveTypeRules } from '../app/admin/leave-config/types/leave-type-sub-forms';
import { EARNED_METHODS, type EarningRefusal } from '../lib/leave-earning';

afterEach(cleanup);
type Messages = typeof en;
const LOCALES = [['en', en], ['ms', ms], ['ta', ta], ['th', th], ['vi', vi_], ['zh', zh]] as unknown as [string, Messages][];
const REFUSALS: EarningRefusal[] = ['event', 'no_balance', 'replacement_credit', 'balance_source'];
const STUDY: EarnedSweepFacts = {
  leaveTypeName: 'Study Leave', annualSwitch: 'off', otherAnnualLeaveTypeNames: ['Yearly Leave'], earnedMethods: [...EARNED_METHODS],
  refusal: null, needsConfirming: false, notInUse: false,
};
const MEDICAL: EarnedSweepFacts = { ...STUDY, leaveTypeName: 'Medical Leave', annualSwitch: 'other_role', needsConfirming: true };
const UP_FRONT: LeaveTypeRules = { accrualMethod: 'grant_on_hire_prorated' };

function Mount({ rules, sweep }: { rules: LeaveTypeRules; sweep: EarnedSweepFacts }) {
  return <EarningMethodForm t={useTranslations('admin.leave')} rules={rules} action={() => {}} leaveTypeId="lt-1" sweep={sweep} />;
}
function mount(sweep: EarnedSweepFacts = STUDY, rules: LeaveTypeRules = UP_FRONT, locale = 'en', messages: Messages = en) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={locale} messages={messages as never} onError={(e) => errors.push(String(e.message ?? e))}>
      <Mount rules={rules} sweep={sweep} />
    </NextIntlClientProvider>,
  );
  const S = messages.admin.leave.subStep;
  const form = view.container.querySelector('form') as HTMLFormElement;
  const user = userEvent.setup();
  const field = (name: string) => screen.getByRole('combobox', { name });
  const choose = async (value: string, name = S.earningMethodLabel) => {
    await user.click(field(name));
    await user.click(screen.getByRole('listbox').querySelector<HTMLElement>(`[data-value="${value}"]`)!);
  };
  const options = async (name = S.earningMethodLabel) => {
    await user.click(field(name));
    const rows = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => [
      o.getAttribute('data-value'), o.querySelector('[data-option-label]')?.textContent, o.querySelector('[data-option-description]')?.textContent ?? '', o.getAttribute('aria-disabled') === 'true',
    ]);
    await user.keyboard('{Escape}');
    return rows;
  };
  /** What a save of the card would send about the method. */
  const sent = () => {
    const fd = new FormData(form);
    return { method: fd.get('method'), chosen: fd.get('earningChosen'), confirmed: fd.get('earningConfirmed'), day: fd.has('accrualDay') ? fd.get('accrualDay') : 'absent' };
  };
  return { S, form, user, field, choose, options, sent, errors };
}
/** The "i" beside the heading of the box. */
const MORE = en.admin.leaveConfigTypes.moreAbout.replace('{title}', en.admin.leave.subStep.earning);
/** What a leave type given up front sends as it stands, and after going to another method and back. */
const NOTHING_CHOSEN = { method: 'grant_on_hire_prorated', chosen: null, confirmed: null, day: 'absent' };

describe('§1 the three methods', () => {
  const PICTURE = [
    ['monthly', 'Monthly Accrual', 'A part of the days every month.', false],
    ['daily', 'Daily Accrual', 'Earned every day, added together once a month.', false],
    ['yearly', 'Yearly Accrual', 'At the start or the end of the leave year.', false],
  ];
  it.each([['Study Leave', STUDY], ['Medical Leave', MEDICAL], ['Annual Leave', { ...STUDY, leaveTypeName: 'Yearly Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [] }]] as [string, EarnedSweepFacts][])(
    '%s: “Earning Method”, one field “Method”, all three can be chosen, each with its sentence in the list', async (_name, sweep) => {
      const { S, field, options } = mount(sweep);
      expect(within(screen.getByTestId('earning-method-box')).getByRole('heading', { name: 'Earning Method' })).toBeVisible();
      expect(field('Method')).toHaveTextContent('Yearly Accrual');
      expect(field(S.creditOn)).toHaveTextContent('1st day of the year');
      expect(await options()).toEqual(PICTURE);
    });

  it('sends the stored method for each, and says that HR chose it only when it starts to earn', async () => {
    const { S, choose, sent } = mount();
    expect(sent()).toEqual(NOTHING_CHOSEN);
    await choose('monthly');
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: '1', confirmed: null, day: '' });
    await choose('end', S.creditOn);
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: '1', confirmed: null, day: '31' });
    await choose('daily');
    expect(sent()).toEqual({ method: 'earned_daily', chosen: '1', confirmed: null, day: 'absent' });
    await choose('yearly');
    expect(sent()).toEqual(NOTHING_CHOSEN); // the first day of the year is leave given up front
    await choose('end', S.creditOn);
    expect(sent()).toEqual({ method: 'earned_yearly_end', chosen: '1', confirmed: null, day: 'absent' });
    await choose('start', S.creditOn);
    expect(sent()).toEqual(NOTHING_CHOSEN);
  });

  it.each([[null, ''], ['none', 'none'], ['grant_on_hire_prorated', 'grant_on_hire_prorated']] as const)(
    'leave given up front, stored as %s: Yearly Accrual on the 1st day of the year, and the save sends back exactly what is stored', async (stored, method) => {
      const { S, field, options, choose, sent } = mount(STUDY, { accrualMethod: stored });
      expect([field(S.earningMethodLabel).textContent, field(S.creditOn).textContent]).toEqual([expect.stringContaining('Yearly Accrual'), expect.stringContaining('1st day of the year')]);
      expect((await options()).map(([value]) => value)).toEqual(['monthly', 'daily', 'yearly']);
      const asStored = { method, chosen: null, confirmed: null, day: 'absent' };
      expect(sent()).toEqual(asStored);
      await choose('daily');
      await choose('yearly');
      expect(sent(), 'gone and come back').toEqual(asStored);
    });

  it('a type that earns already sends no new choice when it is saved as it stands', async () => {
    const { choose, sent } = mount(STUDY, { accrualMethod: 'earned_monthly', accrualDay: 1 });
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: null, confirmed: null, day: '1' });
    await choose('daily');
    expect(sent()).toEqual({ method: 'earned_daily', chosen: '1', confirmed: null, day: 'absent' });
    await choose('monthly');
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: null, confirmed: null, day: '1' });
  });
});

describe('§2 D1: where the days are not earned over a year', () => {
  it.each(REFUSALS)('%s: the methods that earn are greyed out and cannot be picked; the reason is behind the “i”', async (refusal) => {
    const { S, user, field, options, choose, sent } = mount({ ...STUDY, refusal });
    expect((await options()).map(([value, , , disabled]) => [value, disabled])).toEqual([['monthly', true], ['daily', true], ['yearly', false]]);
    await user.click(field(S.earningMethodLabel));
    for (const value of ['monthly', 'daily']) await user.click(screen.getByRole('listbox').querySelector<HTMLElement>(`[data-value="${value}"]`)!);
    await user.keyboard('{Escape}');
    expect(sent()).toEqual(NOTHING_CHOSEN);
    expect((await options(S.creditOn)).map(([value, , , disabled]) => [value, disabled])).toEqual([['start', false], ['end', true]]);
    expect(screen.queryByText(S.earningRefused[refusal])).toBeNull(); // nothing beside the greyed options (2e1666ba)
    await user.click(screen.getByRole('button', { name: MORE }));
    expect(await screen.findByText(S.earningRefused[refusal])).toBeVisible();
  });

  it('a type that may earn has no reason behind the “i”', async () => {
    const { S, user } = mount();
    await user.click(screen.getByRole('button', { name: MORE }));
    expect(await screen.findByText(S.earningMore)).toBeVisible();
    for (const words of Object.values(S.earningRefused)) expect(screen.queryByText(words)).toBeNull();
  });
});

describe('§3 D2: the warning for Medical, Hospitalization, Maternity and Paternity Leave', () => {
  it('says what the plan says, and asks for a tick that the form cannot be sent without', async () => {
    const { S, user, form, choose, sent } = mount(MEDICAL);
    expect(screen.queryByTestId('earning-warning')).toBeNull();
    await choose('monthly');
    const warning = screen.getByTestId('earning-warning');
    expect(warning).toHaveTextContent('Earning month by month gives fewer days early in the year. Please check the legal minimum with your employment law adviser before using it.');
    expect(form.checkValidity()).toBe(false);
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: '1', confirmed: null, day: '' });
    await user.click(within(warning).getByRole('checkbox', { name: S.earningWarningConfirm }));
    expect(form.checkValidity()).toBe(true);
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: '1', confirmed: 'earned_monthly', day: '' });
  });

  it('another method asks again, and going back does not', async () => {
    const { choose, form, user, sent } = mount(MEDICAL);
    await choose('monthly');
    await user.click(screen.getByRole('checkbox'));
    await choose('daily');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect([form.checkValidity(), sent().confirmed]).toEqual([false, null]);
    await choose('monthly');
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(sent().confirmed).toBe('earned_monthly');
    await user.click(screen.getByRole('checkbox'));
    expect([form.checkValidity(), sent().confirmed]).toEqual([false, null]);
  });

  it('is not asked for days given up front, nor for a type that earns already, nor on another leave type', async () => {
    const { S, choose, form, sent } = mount(MEDICAL);
    await choose('end', S.creditOn);
    expect(screen.getByTestId('earning-warning')).toBeVisible();
    await choose('start', S.creditOn);
    expect(screen.queryByTestId('earning-warning')).toBeNull();
    expect([form.checkValidity(), sent()]).toEqual([true, NOTHING_CHOSEN]);
    cleanup();
    const earning = mount(MEDICAL, { accrualMethod: 'earned_monthly', accrualDay: 1 });
    expect(screen.queryByTestId('earning-warning')).toBeNull();
    expect(earning.form.checkValidity()).toBe(true);
    cleanup();
    const study = mount();
    await study.choose('monthly');
    expect(screen.queryByTestId('earning-warning')).toBeNull();
    expect(study.form.checkValidity()).toBe(true);
  });
});

describe('§4 a stored method that is not in use', () => {
  const STORED: LeaveTypeRules = { accrualMethod: 'earned_monthly', accrualDay: 15 };
  it('is shown as what it is, sent back as it was, and never as a choice', () => {
    const { field, sent } = mount({ ...STUDY, notInUse: true }, STORED);
    expect(field('Method')).toHaveTextContent('Monthly Accrual (not in use)');
    expect(screen.getByTestId('earning-stranded')).toHaveTextContent('Study Leave is set to Monthly Accrual, but this is not in use: no run adds days for it.');
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: null, confirmed: null, day: '15' });
  });

  it('starts when HR picks a method from the list, the same one too, and can be taken back', async () => {
    const { choose, options, sent, field } = mount({ ...STUDY, notInUse: true }, STORED);
    expect((await options()).map(([value]) => value)).toEqual(['legacy', 'monthly', 'daily', 'yearly']);
    await choose('monthly');
    expect(field('Method')).toHaveTextContent('Monthly Accrual');
    expect(screen.queryByTestId('earning-stranded')).toBeNull();
    expect(sent()).toMatchObject({ method: 'earned_monthly', chosen: '1' });
    await choose('legacy');
    expect(sent()).toEqual({ method: 'earned_monthly', chosen: null, confirmed: null, day: '15' });
  });

  it('asks for the confirmation too, on Medical Leave', async () => {
    const { choose, form } = mount({ ...MEDICAL, notInUse: true }, STORED);
    expect(form.checkValidity()).toBe(true);
    await choose('monthly');
    expect(screen.getByTestId('earning-warning')).toBeVisible();
    expect(form.checkValidity()).toBe(false);
  });
});

describe('§5 the keyboard', () => {
  it('opens the list, passes over what is greyed out, picks, and stays on the field', async () => {
    const { S, user, field, sent } = mount({ ...STUDY, refusal: 'event' });
    const method = field(S.earningMethodLabel);
    method.focus();
    await user.keyboard('{Enter}{Home}{Enter}');
    expect(method).toHaveFocus();
    expect(method).toHaveTextContent('Yearly Accrual');
    expect(sent()).toEqual(NOTHING_CHOSEN);
  });

  it('reaches the warning after the fields above it, and ticks it with the space bar', async () => {
    const { S, user, field, sent } = mount(MEDICAL);
    field(S.earningMethodLabel).focus();
    await user.keyboard('{Enter}{Home}{Enter}');
    expect(field(S.earningMethodLabel)).toHaveTextContent('Monthly Accrual');
    expect(field(S.earningMethodLabel)).toHaveFocus();
    for (let i = 0; i < 6 && document.activeElement?.getAttribute('type') !== 'checkbox'; i++) await user.tab();
    expect(screen.getByRole('checkbox', { name: S.earningWarningConfirm })).toHaveFocus();
    await user.keyboard(' ');
    expect(sent().confirmed).toBe('earned_monthly');
  });
});

describe('§6 six languages', () => {
  it.each(LOCALES)('%s: the methods, the warning, the note and the four reasons are in the language', async (locale, messages) => {
    const S = messages.admin.leave.subStep;
    const { options, choose, errors } = mount({ ...MEDICAL, notInUse: true }, { accrualMethod: 'earned_daily' }, locale, messages);
    expect((await options()).map(([, label, words]) => [label, words]).slice(1)).toEqual([
      [S.earningByMonth, S.earningByMonthHelp], [S.earningDaily, S.earningDailyHelp], [S.earningYearly, S.earningYearlyHelp],
    ]);
    expect(screen.getByTestId('earning-stranded').textContent).toContain(S.earningDaily);
    await choose('monthly');
    expect(screen.getByTestId('earning-warning').textContent).toBe(S.earningWarning + S.earningWarningConfirm);
    expect(errors).toEqual([]);
    const words = [S.earningWarning, S.earningWarningConfirm, S.earningStrandedNote, S.earningNotInUse, ...REFUSALS.map((r) => S.earningRefused[r])];
    expect(new Set(words).size).toBe(words.length);
    if (locale !== 'en') {
      const E = en.admin.leave.subStep;
      const english = [E.earningWarning, E.earningWarningConfirm, E.earningStrandedNote, E.earningNotInUse, ...REFUSALS.map((r) => E.earningRefused[r])];
      expect(words.filter((w) => english.includes(w))).toEqual([]);
    }
  });
});
