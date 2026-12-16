/**
 * 2e1666ba PART 1 — "LEAVE YEAR TYPE" IS NOW "LEAVE CYCLE", "NONE" IS NOW "FULL ENTITLEMENT (UPFRONT)", AND
 * EVERY OPTION IS DESCRIBED ON SCREEN. Rendered, under the shipping catalogues, in English and Malay.
 *
 * What the reporter approved, word for word (plan, WHAT WE'LL CHANGE, Part 1):
 *   1. Leave Cycle — Company default: follow the company's leave cycle · Calendar Year: 1 January to
 *      31 December · Anniversary Year: from the employee's joining date to the day before the next joining
 *      anniversary · Anniversary to Calendar: from the employee's joining date to 31 December of the same year.
 *   2. "None" becomes "Full Entitlement (Upfront)", described as "The full entitlement is given at the start
 *      of the leave cycle." Monthly and Daily Accrual keep their names and get a one-line description each.
 *   3. Only the words change: the controls post exactly the values they posted before.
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
    archived: false,
    inUse: false,
    cascadeApprovalRules: [],
    cascadeBalanceSourceOf: [],
    eligibility: null,
    durations: null,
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
    essViewConfig: null,
    formulaExplanations: null,
    dayTypeInclusion: null,
    color: null,
    icon: null,
    leaveUnit: 'day',
    yearCycleOverride: null,
    probationEligibility: null,
    visibleToEmployee: null,
    employeeCanApply: null,
    essPlacement: null,
    role: 'annual',
    counting: 'working_days',
    perDateApproval: false,
    duplicateApplicationPolicy: 'allow',
    overrideRules: null,
    allowNegativeBalance: false,
    maxNegativeBalance: null,
    balanceSourceTypeId: null,
    allowUnpaidLeave: false,
    employeeCancelApproved: false,
    cancelNoticeDays: 0,
    cancelAutoApprove: false,
    cancelNotify: false,
    sendToPayroll: false,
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
        sweep={{ leaveTypeName: data.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={{}}
        balanceSourceOptions={[]}
        formulaTemplate={null}
        openTab="identity"
        updateTypeAction={noop}
        archiveTypeAction={noop}
        deleteTypeAction={noop}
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
        annualSwitch: 'on',
        otherAnnualLeaveTypeNames: [],
        earnedMethods: ['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly'],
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

const cycleSelect = (loc: Locale) => screen.getByRole('combobox', { name: sub(loc).yearTypeLabel }) as HTMLSelectElement;
const optionTexts = (select: HTMLSelectElement) => [...select.options].map((o) => [o.value, o.textContent]);
const guideEntries = (el: HTMLElement) =>
  [...el.querySelectorAll('[data-option]')].map((row) => [
    row.getAttribute('data-option'),
    row.querySelector('dt')?.textContent,
    row.querySelector('dd')?.textContent,
  ]);
const posted = (form: HTMLFormElement) => [...new FormData(form).entries()].map(([k, v]) => `${k}=${String(v)}`);

describe('Part 1 · Leave Cycle — renamed, every option described, stored values unchanged', () => {
  it('English: the plan’s own names and descriptions', () => {
    const { errors } = mountTabs('en', typeData());
    expect(screen.getByText('Leave Cycle')).toBeInTheDocument();
    expect(screen.queryByText('Leave Year Type')).toBeNull();
    const select = cycleSelect('en');
    expect(select.getAttribute('name')).toBe('yearCycleValue');
    // The option VALUES are the stored values, untouched; only the words beside them changed.
    expect(optionTexts(select)).toEqual([
      ['', 'Company default'],
      ['a2a', 'Anniversary Year'],
      ['a2c', 'Anniversary to Calendar'],
      ['c2c', 'Calendar Year'],
      // Part 3 — the fifth value, disabled on this Annual Leave type (pinned in 2e1666ba-event-quota.dom.test.tsx).
      ['event', 'Event / Lifetime Quota'],
    ]);
    expect(guideEntries(screen.getByTestId('leave-cycle-options'))).toEqual([
      ['', 'Company default', "Follow the company's leave cycle."],
      ['c2c', 'Calendar Year', '1 January to 31 December.'],
      ['a2a', 'Anniversary Year', "From the employee's joining date to the day before the next joining anniversary."],
      ['a2c', 'Anniversary to Calendar', "From the employee's joining date to 31 December of the same year."],
      [
        'event',
        'Event / Lifetime Quota',
        "No leave year. Days are given per event (a marriage, a bereavement): up to the days per event, and optionally up to a number of events and a number of days over the employee's service. The employee enters the event date when applying. Not available for Annual, Maternity or Paternity leave, whose statutory rules decide their days.",
      ],
    ]);
    expect(errors).toEqual([]);
  });

  it('Malay: the same five options, in Malay', () => {
    const { errors } = mountTabs('ms', typeData());
    const S = sub('ms');
    expect(screen.getByText('Kitaran Cuti')).toBeInTheDocument();
    expect(optionTexts(cycleSelect('ms')).map(([v]) => v)).toEqual(['', 'a2a', 'a2c', 'c2c', 'event']);
    expect(optionTexts(cycleSelect('ms')).map(([, t]) => t)).toEqual([
      S.yearTypeCompanyDefault,
      'Tahun Ulang Tahun',
      'Ulang Tahun ke Kalendar',
      'Tahun Kalendar',
      'Kuota Peristiwa / Sepanjang Perkhidmatan',
    ]);
    const guide = guideEntries(screen.getByTestId('leave-cycle-options'));
    expect(guide.map(([k, , help]) => [k, help])).toEqual([
      ['', S.yearTypeCompanyDefaultHelp],
      ['c2c', '1 Januari hingga 31 Disember.'],
      ['a2a', 'Dari tarikh pekerja menyertai hingga sehari sebelum ulang tahun penyertaan yang berikutnya.'],
      ['a2c', 'Dari tarikh pekerja menyertai hingga 31 Disember tahun yang sama.'],
      ['event', S.yearTypeEventHelp],
    ]);
    for (const [, name, help] of guide) {
      expect(name).not.toMatch(/MISSING_MESSAGE|admin\.leave|\[\[/);
      expect(help).not.toMatch(/MISSING_MESSAGE|admin\.leave|\[\[/);
    }
    expect(errors).toEqual([]);
  });

  it.each([null, 'a2a', 'a2c', 'c2c'])('a stored %s re-renders selected and posts the same value', (stored) => {
    mountTabs('en', typeData({ yearCycleOverride: stored }));
    const select = cycleSelect('en');
    expect(select.value).toBe(stored ?? '');
    expect(posted(select.form!)).toEqual(expect.arrayContaining(['yearCycle=1', `yearCycleValue=${stored ?? ''}`]));
  });
});

describe('Part 1 · Earning Method — None is Full Entitlement (Upfront), each choice described', () => {
  it('English: names, descriptions, and the stored value None always stored', async () => {
    const user = userEvent.setup();
    const { view, errors } = mountEarning('en', { accrualMethod: 'grant_on_hire_prorated' });
    const select = screen.getByRole('combobox', { name: sub('en').earningMethodLabel }) as HTMLSelectElement;
    expect(optionTexts(select)).toEqual([
      ['none', 'Full Entitlement (Upfront)'],
      ['monthly', 'Monthly Accrual'],
      ['daily', 'Daily Accrual'],
      // Part 2.
      ['yearly', 'Yearly Accrual'],
    ]);
    const guide = screen.getByTestId('earning-method-options');
    expect(guideEntries(guide)).toEqual([
      ['none', 'Full Entitlement (Upfront)', 'The full entitlement is given at the start of the leave cycle.'],
      ['monthly', 'Monthly Accrual', 'One twelfth of the entitlement is earned each month, on the credit day you choose.'],
      [
        'daily',
        'Daily Accrual',
        'Earned day by day: entitlement × days completed ÷ days in the leave year. 16 days after 180 days = 7.89 days.',
      ],
      [
        'yearly',
        'Yearly Accrual',
        "The year's entitlement is credited after each full year of service, on the joining anniversary.",
      ],
    ]);
    // The option the form holds is the one marked.
    expect(within(guide).getByText('Full Entitlement (Upfront)').closest('[data-option]')).toHaveAttribute('data-selected', 'true');
    // The renamed option stores exactly what None always stored.
    const form = view.container.querySelector('form') as HTMLFormElement;
    expect(posted(form)).toContain('method=grant_on_hire_prorated');
    await user.selectOptions(select, 'daily');
    expect(posted(form)).toContain('method=earned_daily');
    expect(within(guide).getByText('Daily Accrual').closest('[data-option]')).toHaveAttribute('data-selected', 'true');
    // Part 2 — Yearly Accrual stores 'earned_yearly'.
    await user.selectOptions(select, 'yearly');
    expect(posted(form)).toContain('method=earned_yearly');
    expect(errors).toEqual([]);
  });

  it('Malay: names and descriptions in Malay, none missing', () => {
    const { errors } = mountEarning('ms', { accrualMethod: 'earned_monthly', accrualDay: 1 });
    const select = screen.getByRole('combobox', { name: sub('ms').earningMethodLabel }) as HTMLSelectElement;
    expect(optionTexts(select)).toEqual([
      ['none', 'Kelayakan Penuh (Diberi Awal)'],
      ['monthly', 'Akruan Bulanan'],
      ['daily', 'Akruan Harian'],
      ['yearly', 'Akruan Tahunan'],
    ]);
    expect(guideEntries(screen.getByTestId('earning-method-options')).map(([k, , help]) => [k, help])).toEqual([
      ['none', 'Kelayakan penuh diberikan pada permulaan kitaran cuti.'],
      ['monthly', 'Satu perdua belas daripada kelayakan diperoleh setiap bulan, pada hari kredit yang anda pilih.'],
      [
        'daily',
        'Diperoleh hari demi hari: kelayakan × hari yang telah dilalui ÷ bilangan hari dalam tahun cuti. 16 hari selepas 180 hari = 7.89 hari.',
      ],
      ['yearly', 'Kelayakan setahun dikreditkan selepas setiap tahun perkhidmatan penuh, pada ulang tahun penyertaan.'],
    ]);
    expect(errors).toEqual([]);
  });
});
