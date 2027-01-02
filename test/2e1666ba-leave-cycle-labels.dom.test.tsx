/**
 * 2e1666ba — THE LEAVE CYCLE AND EARNING METHOD DROPDOWNS, RENDERED under the shipping catalogues, in English and Malay.
 *
 * Part 1 (rev 1) renamed "Leave Year Type" to Leave Cycle and described every option on screen. Revision 4 (the plan on
 * board item 2e1666ba, WHAT WE'LL CHANGE 1, 2 and 5) is what this file now pins:
 *   1. Leave Cycle: Calendar Year, Anniversary Year, Anniversary to Calendar, Event / Lifetime Quota. No "Company
 *      default". A type with no cycle of its own shows the required, unselected "Choose a leave cycle" and cannot be
 *      saved blank.
 *   2. Earning Method: Monthly, Daily and Yearly Accrual (54667f1a revision 2). Leave given up front is Yearly Accrual credited
 *      on the 1st day of the year; a type stored on it opens as that and re-posts exactly what it stores.
 *   5. Every option's description is inside the dropdown, under its name; the chosen one's description is under the
 *      closed field; the grey description boxes are gone.
 * The Credit on choice is test/2e1666ba-credit-on.dom.test.tsx; the shared control is test/described-select.dom.test.tsx.
 *
 * The catalogues are rendered through next-intl with onError collected, so a missing key or a broken
 * placeholder fails here rather than painting MISSING_MESSAGE in a browser nobody opened.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
// 3ac01b97 — the tab's save bar redraws the page below the frame after a save (lib/action-navigation.ts).
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, useTranslations } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import { EarningMethodForm, type LeaveTypeRules } from '../app/admin/leave-config/types/leave-type-sub-forms';

const CATALOGUES = { en, ms } as const;
type Locale = keyof typeof CATALOGUES;
const sub = (loc: Locale) =>
  (CATALOGUES[loc] as unknown as { admin: { leave: { subStep: Record<string, string> } } }).admin.leave.subStep;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const noop = () => {};

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: 'lt-annual',
    name: 'Annual Leave',
    code: 'ANNUAL',
    description: null,
    paid: true,
    requiresDocument: false,
    mandatoryAfterDays: null,
    allowedMimeTypes: null,
    maxDocBytes: 10 * 1024 * 1024,
    employeeRemarkRequired: false,
    hrRemarkRequired: false,
    backdatingLimitDays: null,
    maxDaysPerLeaveYear: null,
    maxDaysPeriod: null,
    maxConsecutiveDays: null,
    maxConsecutiveUnit: null,
    minAdvanceDays: null,
    minAdvanceDayType: null,
    customMessages: null,
    dayTypeInclusion: null,
    color: null,
    icon: null,
    leaveUnit: 'day',
    yearCycleOverride: null,
    role: 'annual',
    counting: 'working_days',
    perDateApproval: false,
    allowNegativeBalance: false,
    maxNegativeBalance: null,
    allowUnpaidLeave: false,
    employeeCancelApproved: false,
    cancelNoticeDays: 0,
    cancelAutoApprove: false,
    cancelNotify: false,
    rules: {},
    ...over,
  };
}

function mountTabs(loc: Locale, data: LeaveTypeTabsData) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={(e) => errors.push(String(e.message ?? e))}>
      <LeaveTypeTabs
        type={data}
        sweep={{ leaveTypeName: data.name, annualLeave: true, earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        // 69d66f90 — the Leave Cycle is edited on the Leave Policy page.
        openTab="entitlement"
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={async () => ({ ok: true as const, saved: 0 })}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

function EarningMount({ rules }: { rules: LeaveTypeRules }) {
  const t = useTranslations('admin.leave');
  return (
    <EarningMethodForm
      t={t}
      rules={rules}
      action={noop}
      leaveTypeId="lt-annual"
      sweep={{
        leaveTypeName: 'Annual Leave',
        annualLeave: true,
        earnedMethods: ['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly', 'earned_yearly_end'],
        refusal: null,
        needsConfirming: false,
        notInUse: false,
      }}
    />
  );
}

function mountEarning(loc: Locale, rules: LeaveTypeRules) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={(e) => errors.push(String(e.message ?? e))}>
      <EarningMount rules={rules} />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

type User = ReturnType<typeof userEvent.setup>;
const fieldNamed = (name: string) => screen.getByRole('combobox', { name });
/** The open list's rows as [value, label, description, disabled]; the list is closed again afterwards. */
const listOf = async (user: User, field: HTMLElement) => {
  await user.click(field);
  const rows = within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((o) => [
      o.getAttribute('data-value'),
      o.querySelector('[data-option-label]')?.textContent ?? null,
      o.querySelector('[data-option-description]')?.textContent ?? null,
      o.getAttribute('aria-disabled') === 'true',
    ]);
  await user.keyboard('{Escape}');
  return rows;
};
const choose = async (user: User, field: HTMLElement, value: string) => {
  await user.click(field);
  await user.click(screen.getByRole('listbox').querySelector(`[data-value="${value}"]`) as HTMLElement);
};
/** A description under the closed field. 4a310717: none — each choice is described once, in the list. */
const chosenHelp = (testId: string) => screen.getByTestId(testId).querySelector('[data-described-select-help]')?.textContent ?? null;
/** The one sentence under "Earning Method": the chosen method in a few words (the others hold its place, unread). */
const methodSentence = () => {
  const shown = [...screen.getByTestId('earning-method-box').querySelectorAll('.grid > span:not([aria-hidden="true"])')];
  expect(shown, 'one sentence').toHaveLength(1);
  return shown[0].textContent;
};
const posted = (form: HTMLFormElement) => [...new FormData(form).entries()].map(([k, v]) => `${k}=${String(v)}`);

describe('Leave Cycle — four cycles, each described in the list, no Company default', () => {
  it('English: the plan’s own names and descriptions, the Event row greyed on a refused type with the reason (2bea4d8e)', async () => {
    const user = userEvent.setup();
    const { view, errors } = mountTabs('en', typeData({ yearCycleOverride: 'c2c', eventCycleRefused: true }));
    expect(screen.getByText('Leave Cycle')).toBeInTheDocument();
    expect(screen.queryByText('Leave Year Type')).toBeNull();
    const field = fieldNamed(sub('en').yearTypeLabel);
    expect(field).toHaveTextContent('Calendar Year');
    expect(chosenHelp('leave-cycle-field')).toBeNull();
    // The option VALUES are the stored values, untouched; only the words beside them changed.
    expect(await listOf(user, field)).toEqual([
      ['c2c', 'Calendar Year', '1 January to 31 December.', false],
      ['a2a', 'Anniversary Year', "From the employee's joining date to the day before the next joining anniversary.", false],
      ['a2c', 'Anniversary to Calendar', "From the employee's joining date to 31 December of the same year.", false],
      [
        'event',
        'Event / Lifetime Quota',
        'Not for Annual Leave: its days are given each leave year.',
        true,
      ],
    ]);
    // No "Company default" anywhere, and the grey description box is gone.
    expect(view.container.textContent).not.toContain('Company default');
    expect(screen.queryByTestId('leave-cycle-options')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('Malay: the same four options, in Malay, none missing', async () => {
    const user = userEvent.setup();
    const { errors } = mountTabs('ms', typeData({ yearCycleOverride: 'a2a' }));
    const S = sub('ms');
    expect(screen.getByText('Kitaran Cuti')).toBeInTheDocument();
    const rows = await listOf(user, fieldNamed(S.yearTypeLabel));
    expect(rows.map(([v, label, help]) => [v, label, help])).toEqual([
      ['c2c', 'Tahun Kalendar', '1 Januari hingga 31 Disember.'],
      ['a2a', 'Tahun Ulang Tahun', 'Dari tarikh pekerja menyertai hingga sehari sebelum ulang tahun penyertaan yang berikutnya.'],
      ['a2c', 'Ulang Tahun ke Kalendar', 'Dari tarikh pekerja menyertai hingga 31 Disember tahun yang sama.'],
      ['event', 'Kuota Peristiwa / Sepanjang Perkhidmatan', S.yearTypeEventOptionHelp],
    ]);
    // Open to this type, so its own description stands there, as in English for a type that is not refused.
    expect(en.admin.leave.subStep.yearTypeEventOptionHelp).toBe(
      "No leave year. Days are given per event (a marriage, a bereavement): up to the days per event, and optionally up to a number of events and a number of days over the employee's service. The employee enters the event date when applying.",
    );
    for (const [, label, help] of rows) {
      expect(label).not.toMatch(/MISSING_MESSAGE|admin\.leave|\[\[/);
      expect(help).not.toMatch(/MISSING_MESSAGE|admin\.leave|\[\[/);
    }
    expect(errors).toEqual([]);
  });

  it('a type with no cycle of its own: the required "Choose a leave cycle", which cannot be saved blank', async () => {
    const user = userEvent.setup();
    mountTabs('en', typeData({ yearCycleOverride: null }));
    const field = fieldNamed(sub('en').yearTypeLabel);
    expect(field).toHaveTextContent('Choose a leave cycle');
    expect(field).toHaveAttribute('aria-required', 'true');
    expect(chosenHelp('leave-cycle-field')).toBeNull();
    const form = field.closest('form') as HTMLFormElement;
    // The browser refuses the form: the required proxy is empty. Nothing in the list posts a blank.
    expect(form.checkValidity()).toBe(false);
    expect((await listOf(user, field)).map(([v]) => v)).toEqual(['c2c', 'a2a', 'a2c', 'event']);
    await choose(user, field, 'c2c');
    expect(form.checkValidity()).toBe(true);
    expect(posted(form)).toEqual(expect.arrayContaining(['yearCycle=1', 'yearCycleValue=c2c']));
    expect(field).toHaveTextContent('Calendar Year');
  });

  it.each(['a2a', 'a2c', 'c2c', 'event'])('a stored %s re-renders chosen and posts the same value', (stored) => {
    mountTabs('en', typeData({ yearCycleOverride: stored }));
    const form = fieldNamed(sub('en').yearTypeLabel).closest('form') as HTMLFormElement;
    // The required choice is met (an event type's own quota numbers are its own fields, pinned in the event file).
    const proxy = screen.getByTestId('leave-cycle-field').querySelector('[data-described-select-required]') as HTMLInputElement;
    expect(proxy.validity.valid).toBe(true);
    expect(posted(form)).toEqual(expect.arrayContaining(['yearCycle=1', `yearCycleValue=${stored}`]));
  });
});

describe('Earning Method — Monthly, Daily and Yearly Accrual, each described in the list', () => {
  it('English: leave given up front shows as Yearly Accrual on the 1st day of the year, and re-posts what it stores', async () => {
    const user = userEvent.setup();
    const { view, errors } = mountEarning('en', { accrualMethod: 'grant_on_hire_prorated' });
    const field = fieldNamed(sub('en').earningMethodLabel);
    expect(field).toHaveTextContent('Yearly Accrual');
    expect(chosenHelp('earning-method-field')).toBeNull();
    // 80f9d462: the line under the heading says when the days are given with the method chosen, and what a new joiner receives.
    expect(methodSentence()).toBe('Employees receive the year’s days on 1 January. New joiners receive the full year’s days when they join.');
    expect(fieldNamed(sub('en').creditOn)).toHaveTextContent('1st day of the year');
    expect(await listOf(user, field)).toEqual([
      // 54667f1a — the sentences of the approved picture; the worked figure (16 days, 180 days, 7.89) is behind the "i".
      ['monthly', 'Monthly Accrual', 'A part of the days every month.', false],
      ['daily', 'Daily Accrual', 'Earned every day, added together once a month.', false],
      ['yearly', 'Yearly Accrual', 'At the start or the end of the leave year.', false],
    ]);
    // The grey description box is gone.
    expect(view.container.textContent).not.toContain('Full Entitlement');
    expect(screen.queryByTestId('earning-method-options')).toBeNull();
    const form = view.container.querySelector('form') as HTMLFormElement;
    expect(posted(form)).toContain('method=grant_on_hire_prorated');
    await choose(user, field, 'daily');
    expect(posted(form)).toContain('method=earned_daily');
    expect(methodSentence()).toBe('Employees earn the leave every day. The days are added together once a month. New joiners earn from the day they join.');
    expect(sub('en').earningMappingHelp).toContain('7.89 days after 180 days');
    expect(screen.queryByRole('combobox', { name: sub('en').creditOn })).toBeNull();
    // Yearly on the 1st day of the year stores what this type stored, exactly.
    await choose(user, field, 'yearly');
    expect(fieldNamed(sub('en').creditOn)).toHaveTextContent('1st day of the year');
    expect(posted(form)).toContain('method=grant_on_hire_prorated');
    expect(errors).toEqual([]);
  });

  it.each([
    ['none', 'none'],
    [null, ''],
  ] as const)('a stored up-front %s re-posts verbatim (%s) as Yearly Accrual on the 1st day of the year', (stored, posts) => {
    const { view } = mountEarning('en', { accrualMethod: stored });
    expect(fieldNamed(sub('en').earningMethodLabel)).toHaveTextContent('Yearly Accrual');
    expect(fieldNamed(sub('en').creditOn)).toHaveTextContent('1st day of the year');
    expect(posted(view.container.querySelector('form') as HTMLFormElement)).toContain(`method=${posts}`);
  });

  it('Malay: names and descriptions in Malay, none missing', async () => {
    const user = userEvent.setup();
    const { errors } = mountEarning('ms', { accrualMethod: 'earned_monthly', accrualDay: 1 });
    const rows = await listOf(user, fieldNamed(sub('ms').earningMethodLabel));
    expect(rows.map(([v, label, help]) => [v, label, help])).toEqual([
      ['monthly', 'Akruan Bulanan', 'Sebahagian daripada hari cuti setiap bulan.'],
      ['daily', 'Akruan Harian', 'Diperoleh setiap hari, ditambah sekali gus setiap bulan.'],
      ['yearly', 'Akruan Tahunan', 'Pada awal atau akhir tahun cuti.'],
    ]);
    expect(fieldNamed(sub('ms').creditOn)).toHaveTextContent('Hari pertama bulan');
    expect(errors).toEqual([]);
  });
});
