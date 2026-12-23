/**
 * b3170ce6 · LEAVE ENTITLEMENTS › "WHO IS ELIGIBLE" — SEARCHABLE ORGANISATION PICKERS, RENDERED.
 *
 * The approved plan:
 *   · the eight organisation pickers get a search box; typing narrows the list (any part of the name, case
 *     ignored), a non-match shows "No results found", several values can still be picked;
 *   · they offer every ACTIVE catalogue choice, including one limited to particular companies, which names its
 *     companies on a second line;
 *   · a value a rule holds that was since switched off stays selected, reads "<name> (inactive)", survives Save,
 *     and is never offered as a new choice;
 *   · Marital status, Gender, Probation and the service unit are unchanged (no search box);
 *   · the eligibility payload the form posts is unchanged.
 *
 * Mounted under the SHIPPING catalogues with next-intl's onError collected, so a missing message fails here.
 * Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
// The leave-type tabs redraw through the app router after a tab save (3ac01b97); the same mock main's tab tests use.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { buildOrgEligibilityOptions } from '../lib/leave-org-eligibility-options';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
type Msgs = { admin: { leave: Record<string, string>; profileOptions: { category: Record<string, string> } } };
const M = (loc: Locale) => (CATALOGUES[loc] as unknown as Msgs).admin;

afterEach(() => cleanup());
const noop = () => {};
const savedNothing: SaveLeaveTypeTab = async () => ({ ok: true, saved: 0 });

const COMPANIES = [
  { id: 'co-north', name: 'Northwind Trading (fictional)' },
  { id: 'co-south', name: 'Southbay Logistics (fictional)' },
];
// A fictional catalogue: 12 active branches (one limited to Northwind), one inactive branch; two sections.
const BRANCH_NAMES = ['Ampang', 'Bangsar', 'Cheras', 'Damansara', 'Gombak', 'Ipoh', 'Johor Bahru', 'Kepong', 'Klang', 'Melaka', 'Penang'];
const CATALOGUE = {
  branch: [
    ...BRANCH_NAMES.map((n, i) => ({ value: `BR${i + 1}`, label: n, isActive: true, scopeCompanyIds: null })),
    { value: 'BR_NW', label: 'Northwind Depot', isActive: true, scopeCompanyIds: ['co-north'] },
    { value: 'BR_OLD', label: 'Old Town', isActive: false, scopeCompanyIds: null },
  ],
  section: [
    { value: 'SEC_FIN', label: 'Finance', isActive: true, scopeCompanyIds: null },
    { value: 'SEC_OPS', label: 'Operations', isActive: true, scopeCompanyIds: null },
  ],
};

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: 'lt-study', name: 'Study Leave', code: 'STUDY_LEAVE', description: null, paid: true, archived: false,
    inUse: false, cascadeApprovalRules: [], cascadeBalanceSourceOf: [], eligibility: null, durations: null,
    requiresDocument: false, mandatoryAfterDays: null, allowedMimeTypes: null, maxDocBytes: 10 * 1024 * 1024,
    employeeRemarkRequired: false, hrRemarkRequired: false, backdatingLimitDays: null, maxDaysPerLeaveYear: null,
    maxDaysPeriod: null, maxConsecutiveDays: null, maxConsecutiveUnit: null, minAdvanceDays: null,
    minAdvanceDayType: null, customMessages: null,
    dayTypeInclusion: null, color: 'blue', icon: 'graduationcap', leaveUnit: 'day', yearCycleOverride: null,
    probationEligibility: null, role: null,
    counting: 'working_days', perDateApproval: false, duplicateApplicationPolicy: 'allow', overrideRules: null,
    allowNegativeBalance: false, maxNegativeBalance: null, balanceSourceTypeId: null, allowUnpaidLeave: false,
    employeeCancelApproved: false, cancelNoticeDays: 0, cancelAutoApprove: false, cancelNotify: false,
    sendToPayroll: false, rules: {},
    ...over,
  };
}

function mount(loc: Locale, data: LeaveTypeTabsData) {
  const errors: string[] = [];
  const { options, inactiveLabels } = buildOrgEligibilityOptions(CATALOGUE, COMPANIES);
  const view = render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={(e) => errors.push(String((e as Error).message ?? e))}>
      <LeaveTypeTabs
        type={data}
        sweep={{ leaveTypeName: data.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={options}
        orgInactiveLabels={inactiveLabels}
        balanceSourceOptions={[]}
        openTab="eligibility"
        updateTypeAction={noop}
        archiveTypeAction={noop}
        deleteTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={savedNothing}
      />
    </NextIntlClientProvider>,
  );
  const form = view.container.querySelector('input[name="eligibility"][value="1"]')!.closest('form') as HTMLFormElement;
  return { view, form, errors };
}

/** The picker whose caption is `caption`: its trigger is labelled by the caption. */
const trigger = (form: HTMLFormElement, caption: string) => within(form).getByRole('button', { name: caption });
/** 69d66f90 — every section of the Leave Type page is on screen now (no step buttons), so the rows are read inside the
 *  eligibility card, where the picker draws them. */
const eligibilityForm = () => document.querySelector('input[name="eligibility"][value="1"]')!.closest('form') as HTMLFormElement;
const rowNames = () => within(eligibilityForm()).queryAllByRole('checkbox').map((r) => r.textContent ?? '');

describe('b3170ce6 · the organisation pickers can be searched, in every locale', () => {
  it.each(LOCALES)('%s — Branch has a search box; typing narrows; a non-match says so', async (loc) => {
    const user = userEvent.setup();
    const { form, errors } = mount(loc, typeData());
    const m = M(loc);
    await user.click(trigger(form, m.profileOptions.category.branch));
    const search = within(form).getByRole('searchbox', { name: m.leave.eligibilitySearchPlaceholder });
    // Empty search: the full active list (12) can be scrolled; the inactive branch is not offered.
    expect(rowNames()).toHaveLength(12);
    expect(rowNames().some((n) => n.includes('Old Town'))).toBe(false);
    // Any part of the name, case ignored.
    await user.type(search, 'PANG');
    expect(rowNames()).toEqual(['Ampang']);
    await user.clear(search);
    await user.type(search, 'zzz');
    expect(rowNames()).toEqual([]);
    expect(within(form).getByRole('status').textContent).toBe(m.leave.eligibilityNoResults);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('the short fixed lists keep no search box', async () => {
    const user = userEvent.setup();
    const { form } = mount('en', typeData());
    const m = M('en');
    for (const caption of [m.leave.eligibilityMaritalLabel, m.leave.eligibilityGenderLabel]) {
      await user.click(trigger(form, caption));
      expect(within(form).queryByRole('searchbox')).toBeNull();
      await user.keyboard('{Escape}');
    }
    // Probation and the service unit stay native selects.
    expect(within(form).getByRole('combobox', { name: m.leave.eligibilityProbationLabel }).tagName).toBe('SELECT');
    expect(within(form).getByRole('combobox', { name: m.leave.eligibilityMinServiceUnitLabel }).tagName).toBe('SELECT');
  });
});

describe('b3170ce6 · choices and the posted payload', () => {
  it('a company-limited branch is offered, naming its company; picks made through search post as before', async () => {
    const user = userEvent.setup();
    const { form } = mount('en', typeData());
    const m = M('en');
    await user.click(trigger(form, m.profileOptions.category.branch));
    const search = within(form).getByRole('searchbox', { name: m.leave.eligibilitySearchPlaceholder });
    await user.type(search, 'northwind');
    const row = screen.getByRole('checkbox', { name: /Northwind Depot/ });
    expect(row.textContent).toBe('Northwind DepotNorthwind Trading (fictional)');
    await user.click(row);
    await user.clear(search);
    await user.type(search, 'klang');
    await user.click(screen.getByRole('checkbox', { name: 'Klang' }));
    const fd = new FormData(form);
    expect(fd.getAll('orgBranch')).toEqual(['BR_NW', 'BR9']); // Klang is the ninth fixture branch
    // The search box posts nothing.
    expect([...fd.keys()].filter((k) => !['id', 'name', 'eligibility', 'maritalStatus', 'gender', 'minServiceMonths', 'minServiceUnit', 'probation', 'orgBranch'].includes(k))).toEqual([]);
  });

  it('a switched-off branch a rule holds stays selected as "<name> (inactive)" and survives Save', async () => {
    const user = userEvent.setup();
    const { form } = mount('en', typeData({ eligibility: { orgBranch: ['BR_OLD', 'BR1'], orgSection: ['SEC_GONE'] } }));
    const m = M('en');
    expect(new FormData(form).getAll('orgBranch')).toEqual(['BR_OLD', 'BR1']);
    // The chip reads the catalogue name, marked inactive; a value the catalogue no longer knows shows as stored.
    expect(within(form).getByRole('button', { name: m.leave.chipRemoveAria.replace('{name}', 'Old Town (inactive)') })).toBeTruthy();
    expect(within(form).getByRole('button', { name: m.leave.chipRemoveAria.replace('{name}', 'SEC_GONE') })).toBeTruthy();
    expect(new FormData(form).getAll('orgSection')).toEqual(['SEC_GONE']);
    // Removed, it can be found again only because it was already held — a fresh rule never offers it.
    cleanup();
    const fresh = mount('en', typeData());
    await user.click(trigger(fresh.form, m.profileOptions.category.branch));
    expect(rowNames().some((n) => n.includes('Old Town'))).toBe(false);
  });
});

describe('b3170ce6 · buildOrgEligibilityOptions', () => {
  it('offers active rows of every scope, names scoped companies, and keeps inactive rows as names only', () => {
    const { options, inactiveLabels } = buildOrgEligibilityOptions(
      {
        branch: [
          { value: 'A', label: 'Alpha', isActive: true, scopeCompanyIds: null },
          { value: 'B', label: 'Alpha', isActive: true, scopeCompanyIds: ['co-north', 'co-south'] },
          { value: 'C', label: 'Gamma', isActive: true, scopeCompanyIds: ['co-hidden'] },
          { value: 'D', label: 'Delta', isActive: false, scopeCompanyIds: null },
        ],
      },
      COMPANIES,
    );
    expect(options.branch).toEqual([
      { value: 'A', label: 'Alpha (A)' },
      { value: 'B', label: 'Alpha (B)', description: 'Northwind Trading (fictional), Southbay Logistics (fictional)' },
      { value: 'C', label: 'Gamma' },
    ]);
    expect(inactiveLabels.branch).toEqual({ D: 'Delta' });
    // Every one of the eight fields is keyed, even when the catalogue has nothing for it.
    expect(Object.keys(options).sort()).toEqual(['base', 'branch', 'category', 'division', 'line', 'region', 'section', 'team']);
    expect(options.team).toEqual([]);
  });
});
