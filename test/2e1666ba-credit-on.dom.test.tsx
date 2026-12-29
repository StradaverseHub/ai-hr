/**
 * 2e1666ba rev 4 — "CREDIT ON", RENDERED. After Monthly or Yearly Accrual, HR chooses when the leave is credited
 * (plan, WHAT WE'LL CHANGE 3 and GOOD TO KNOW):
 *
 *   Monthly — 1st day of the month (accrual day 1; a stored NULL also means day 1 and is re-posted as NULL) or last day
 *             of the month (31, which the engine clamps to each month's end). A day saved earlier (2..30) is shown as
 *             "Day N (current setting)" and re-posted unchanged until HR picks one of the two.
 *   Yearly  — 1st day of the year (leave given up front: the stored up-front method re-posted VERBATIM) or last day of
 *             the year ('earned_yearly_end'; 54667f1a: any leave type, greyed out only where days are not earned over a year).
 *             A type stored on the up-front method opens as Full Entitlement, which stores the same value.
 *   Daily   — no credit day.
 *   The earlier Yearly Accrual ('earned_yearly', on each joining anniversary) is kept exactly as stored, shown as the
 *   chosen option, until HR picks another method.
 *
 * Every expected value is the literal the service stores, written out here, not read back from the component.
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
import {
  EarningMethodForm,
  type EarnedSweepFacts,
  type LeaveTypeRules,
} from '../app/admin/leave-config/types/leave-type-sub-forms';

afterEach(cleanup);

const S = en.admin.leave.subStep;
const EARNED = ['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly', 'earned_yearly_end'];
const ANNUAL: EarnedSweepFacts = { leaveTypeName: 'AL', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: EARNED, refusal: null, needsConfirming: false, notInUse: false };
/** A leave type whose days are not earned over a year: here one that uses another type's balance. */
const REFUSED: EarnedSweepFacts = { ...ANNUAL, leaveTypeName: 'SL', annualSwitch: 'off', refusal: 'balance_source' };
const OTHER: EarnedSweepFacts = { leaveTypeName: 'MC', annualSwitch: 'other_role', otherAnnualLeaveTypeNames: [], earnedMethods: EARNED, refusal: null, needsConfirming: false, notInUse: false };

function Mount({ rules, sweep }: { rules: LeaveTypeRules; sweep: EarnedSweepFacts }) {
  const t = useTranslations('admin.leave');
  return <EarningMethodForm t={t} rules={rules} action={() => {}} leaveTypeId="lt-1" sweep={sweep} />;
}
function mount(rules: LeaveTypeRules, sweep: EarnedSweepFacts = ANNUAL, locale = 'en', messages: Record<string, unknown> = en) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={locale} messages={messages} onError={(e) => errors.push(String(e.message ?? e))}>
      <Mount rules={rules} sweep={sweep} />
    </NextIntlClientProvider>,
  );
  const form = view.container.querySelector('form') as HTMLFormElement;
  return { view, form, errors };
}

type User = ReturnType<typeof userEvent.setup>;
const methodField = () => screen.getByRole('combobox', { name: S.earningMethodLabel });
const creditField = () => screen.getByRole('combobox', { name: S.creditOn });
const listOf = async (user: User, field: HTMLElement) => {
  await user.click(field);
  const rows = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((o) => [o.getAttribute('data-value'), o.querySelector('[data-option-label]')?.textContent, o.getAttribute('aria-disabled') === 'true']);
  await user.keyboard('{Escape}');
  return rows;
};
const choose = async (user: User, field: HTMLElement, value: string) => {
  await user.click(field);
  await user.click(screen.getByRole('listbox').querySelector(`[data-value="${value}"]`) as HTMLElement);
};
/** What the card would send, as `key=value` for the two fields this file is about. */
const sent = (form: HTMLFormElement) => {
  const fd = new FormData(form);
  return { method: fd.get('method'), accrualDay: fd.has('accrualDay') ? fd.get('accrualDay') : 'absent' };
};

describe('Monthly Accrual — Credit on the 1st or the last day of the month', () => {
  it('offers the two days; the 1st posts 1, the last day posts 31', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: 'earned_monthly', accrualDay: 1 });
    expect(creditField()).toHaveTextContent('1st day of the month');
    expect(await listOf(user, creditField())).toEqual([
      ['start', '1st day of the month', false],
      ['end', 'Last day of the month', false],
    ]);
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '1' });
    await choose(user, creditField(), 'end');
    expect(creditField()).toHaveTextContent('Last day of the month');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '31' });
    await choose(user, creditField(), 'start');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '1' });
  });

  it('a stored 31 reads as the last day of the month', () => {
    const { form } = mount({ accrualMethod: 'earned_monthly', accrualDay: 31 });
    expect(creditField()).toHaveTextContent('Last day of the month');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '31' });
  });

  it('a stored NULL (day 1) reads as the 1st and is re-posted as NULL, so a save rewrites nothing', () => {
    const { form } = mount({ accrualMethod: 'earned_monthly', accrualDay: null });
    expect(creditField()).toHaveTextContent('1st day of the month');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '' });
  });

  it('a stored 15 is kept: "Day 15 (current setting)", re-posted unchanged until HR picks the 1st or the last day', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: 'earned_monthly', accrualDay: 15 });
    expect(creditField()).toHaveTextContent('Day 15 (current setting)');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '15' });
    expect(await listOf(user, creditField())).toEqual([
      ['start', '1st day of the month', false],
      ['end', 'Last day of the month', false],
      ['current', 'Day 15 (current setting)', false],
    ]);
    await choose(user, creditField(), 'end');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '31' });
    // Choosing it back re-posts the stored day.
    await choose(user, creditField(), 'current');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '15' });
  });

  it('moving onto Monthly from another method starts on the 1st; leaving it posts no accrual day', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: 'earned_daily' });
    expect(screen.queryByRole('combobox', { name: S.creditOn })).toBeNull();
    expect(sent(form)).toEqual({ method: 'earned_daily', accrualDay: 'absent' });
    await choose(user, methodField(), 'monthly');
    expect(creditField()).toHaveTextContent('1st day of the month');
    expect(sent(form)).toEqual({ method: 'earned_monthly', accrualDay: '' });
    await choose(user, methodField(), 'daily');
    expect(sent(form)).toEqual({ method: 'earned_daily', accrualDay: 'absent' });
  });
});

describe('Yearly Accrual — Credit on the 1st or the last day of the year', () => {
  it('on Annual Leave: the 1st re-posts the up-front method, the last day stores earned_yearly_end', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: 'grant_on_hire_prorated' });
    expect(methodField()).toHaveTextContent('Full Entitlement');
    await choose(user, methodField(), 'yearly');
    expect(creditField()).toHaveTextContent('1st day of the year');
    expect(await listOf(user, creditField())).toEqual([
      ['start', '1st day of the year', false],
      ['end', 'Last day of the year', false],
    ]);
    expect(sent(form)).toEqual({ method: 'grant_on_hire_prorated', accrualDay: 'absent' });
    await choose(user, creditField(), 'end');
    expect(sent(form)).toEqual({ method: 'earned_yearly_end', accrualDay: 'absent' });
    // 54667f1a — an earned method no longer holds the Annual Leave switch on: another leave type may earn too.
    expect(screen.getByRole('switch', { name: S.annualLeaveSwitchLabel })).toBeEnabled();
    await choose(user, creditField(), 'start');
    expect(sent(form)).toEqual({ method: 'grant_on_hire_prorated', accrualDay: 'absent' });
  });

  it('a stored earned_yearly_end reads as Yearly Accrual, last day of the year, and re-posts it', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: 'earned_yearly_end' });
    expect(methodField()).toHaveTextContent('Yearly Accrual');
    expect(creditField()).toHaveTextContent('Last day of the year');
    expect(sent(form)).toEqual({ method: 'earned_yearly_end', accrualDay: 'absent' });
    // 4a310717 — each choice is described where it is chosen, once.
    await user.click(creditField());
    expect(screen.getByRole('listbox').querySelector('[data-value="end"]')).toHaveTextContent(S.yearEndHelp);
    await user.keyboard('{Escape}');
    expect(sent(form)).toEqual({ method: 'earned_yearly_end', accrualDay: 'absent' });
  });

  it('from Monthly to Yearly (1st day) stores grant_on_hire_prorated, as Full Entitlement (Upfront) did', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: 'earned_monthly', accrualDay: 1 });
    await choose(user, methodField(), 'yearly');
    expect(creditField()).toHaveTextContent('1st day of the year');
    expect(sent(form)).toEqual({ method: 'grant_on_hire_prorated', accrualDay: 'absent' });
  });

  it('on any other type the last day can be picked too', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: null }, OTHER);
    await choose(user, methodField(), 'yearly');
    await choose(user, creditField(), 'end');
    expect(sent(form)).toEqual({ method: 'earned_yearly_end', accrualDay: 'absent' });
  });

  it('where days are not earned over a year the last day is greyed out, with no reason, and cannot be picked', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: null }, REFUSED);
    await choose(user, methodField(), 'yearly');
    expect(await listOf(user, creditField())).toEqual([
      ['start', '1st day of the year', false],
      ['end', 'Last day of the year', true],
    ]);
    await user.click(creditField());
    const lastDay = screen.getByRole('listbox').querySelector('[data-value="end"]') as HTMLElement;
    expect(lastDay.textContent).toBe(S.yearEnd + S.yearEndHelp);
    await user.click(lastDay);
    expect(sent(form)).toEqual({ method: '', accrualDay: 'absent' });
  });

  it('an unconfigured type choosing Yearly (1st day) leaves Not configured with grant_on_hire_prorated', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: null, accrualUnconfigured: '2026-01-01T00:00:00.000Z' }, OTHER);
    expect(methodField()).toHaveTextContent(S.earningNotConfigured);
    expect(screen.queryByRole('combobox', { name: S.creditOn })).toBeNull();
    expect(sent(form)).toEqual({ method: '', accrualDay: 'absent' });
    await choose(user, methodField(), 'yearly');
    expect(sent(form)).toEqual({ method: 'grant_on_hire_prorated', accrualDay: 'absent' });
  });
});

describe('the earlier Yearly Accrual (earned_yearly, on each joining anniversary) is kept until HR picks another', () => {
  it('on Annual Leave: shown chosen, re-posted verbatim, and replaceable', async () => {
    const user = userEvent.setup();
    const { view, form } = mount({ accrualMethod: 'earned_yearly' });
    expect(methodField()).toHaveTextContent(S.earningYearlyLegacy);
    expect(screen.queryByRole('combobox', { name: S.creditOn })).toBeNull();
    expect(view.container.textContent).not.toContain(S.earningLegacyMethodNote);
    expect(sent(form)).toEqual({ method: 'earned_yearly', accrualDay: 'absent' });
    expect(await listOf(user, methodField())).toEqual([
      ['legacy', S.earningYearlyLegacy, false],
      ['full', S.earningFull, false],
      ['monthly', S.earningByMonth, false],
      ['daily', S.earningDaily, false],
      ['yearly', S.earningYearly, false],
    ]);
    await choose(user, methodField(), 'yearly');
    await choose(user, creditField(), 'end');
    expect(sent(form)).toEqual({ method: 'earned_yearly_end', accrualDay: 'absent' });
  });

  it('on any other type: not in use, noted, re-posted verbatim', async () => {
    const user = userEvent.setup();
    const { form } = mount({ accrualMethod: 'earned_yearly' }, { ...OTHER, notInUse: true });
    expect(screen.getByTestId('earning-stranded')).toBeInTheDocument();
    expect(sent(form)).toEqual({ method: 'earned_yearly', accrualDay: 'absent' });
    expect((await listOf(user, methodField()))[0]).toEqual(['legacy', `${S.earningYearlyLegacy} (not in use)`, false]);
  });
});

describe('every catalogue names the Credit on choices', () => {
  const LOCALES = [
    ['en', en],
    ['ms', ms],
    ['ta', ta],
    ['th', th],
    ['vi', vi_],
    ['zh', zh],
  ] as const;
  it.each(LOCALES.map(([loc, m]) => [loc, m] as const))('%s', (loc, messages) => {
    const sub = (messages as unknown as { admin: { leave: { subStep: Record<string, string> } } }).admin.leave.subStep;
    for (const key of [
      'creditOn',
      'monthStart',
      'monthStartHelp',
      'monthEnd',
      'monthEndHelp',
      'yearStart',
      'yearStartHelp',
      'yearEnd',
      'yearEndHelp',
      'accrualDayCurrentHelp',
      'earningYearlyLegacy',
      'earningYearlyLegacyHelp',
      'earningYearlyEndName',
      'yearTypeChoose',
      'yearTypeEventOptionHelp',
    ]) {
      expect(typeof sub[key], `${loc}.${key}`).toBe('string');
      if (loc !== 'en') expect(sub[key], `${loc}.${key} is untranslated English`).not.toBe(S[key as keyof typeof S]);
    }
    expect(sub.accrualDayCurrent, `${loc}: lost {n}`).toContain('{n}');
    const views = [
      mount({ accrualMethod: 'earned_monthly', accrualDay: 15 }, ANNUAL, loc, messages as Record<string, unknown>),
      mount({ accrualMethod: 'earned_yearly_end' }, ANNUAL, loc, messages as Record<string, unknown>),
    ];
    for (const { view, errors } of views) {
      const credit = within(view.container).getByRole('combobox', { name: sub.creditOn });
      expect(credit.textContent, loc).not.toMatch(/MISSING_MESSAGE|admin\.leave|\{n\}/);
      expect((credit.textContent ?? '').trim().length, loc).toBeGreaterThan(0);
      expect(errors, loc).toEqual([]);
    }
    expect(within(views[0]!.view.container).getByRole('combobox', { name: sub.creditOn }).textContent).toContain('15');
  });
});
