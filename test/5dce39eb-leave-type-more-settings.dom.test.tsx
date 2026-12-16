/**
 * 5dce39eb · Remove unnecessary fields from Leave Entitlement step 1 — RENDERED.
 *
 * The owner-approved plan, as the administrator sees tab 1 ("The leave type"):
 *   · "Reason for change" and "Leave Unit" are gone, and the identity save posts neither the reason nor the
 *     `leaveUnit=1` marker — so saving an Hour type's details keeps it Hour (what the action then stores is pinned
 *     in test/5dce39eb-leave-type-identity-save.test.ts);
 *   · "Keep this type's name from the AI", Employee Tab Placement and Employee Leave View Configuration sit together
 *     in one "More settings" section at the bottom of the tab, CLOSED by default;
 *   · each of the three keeps its own form, marker and Save, and those saves still post what they posted before;
 *   · the other tab-1 settings (leave cycle, employee visibility, payroll) stay outside the section.
 *
 * Mounted under the SHIPPING catalogues of all six locales with next-intl's onError collected, so a missing message
 * fails here. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
type Catalogue = {
  admin: {
    leave: Record<string, string> & { placement: Record<string, string>; essView: Record<string, string> };
    leaveConfigTypes: { moreSettings: { title: string; hint: string } };
  };
};
const M = (loc: Locale) => (CATALOGUES[loc] as unknown as Catalogue).admin;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const noop = () => {};

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: 'lt-study-hours',
    name: 'Study Release',
    code: 'STUDY_HRS_FIC',
    description: 'Hourly release for evening classes (fictional).',
    paid: true,
    aiSensitive: true,
    archived: false,
    inUse: true,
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
    essViewConfig: { taken: true, available: true, eligible: false },
    formulaExplanations: null,
    dayTypeInclusion: null,
    color: null,
    icon: null,
    leaveUnit: 'hour',
    yearCycleOverride: null,
    probationEligibility: null,
    visibleToEmployee: null,
    employeeCanApply: null,
    essPlacement: 'secondary',
    role: null,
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

function mount(loc: Locale, data: LeaveTypeTabsData, updateTypeAction: (fd: FormData) => void = noop) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider
      locale={loc}
      messages={CATALOGUES[loc]}
      onError={(e) => {
        errors.push(String((e as Error).message ?? e));
      }}
    >
      <LeaveTypeTabs
        type={data}
        sweep={{ leaveTypeName: data.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={{}}
        balanceSourceOptions={[]}
        formulaTemplate={null}
        openTab="identity"
        updateTypeAction={updateTypeAction}
        archiveTypeAction={noop}
        deleteTypeAction={noop}
        setTypeRulesAction={noop}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

const moreSettings = (container: HTMLElement) =>
  container.querySelector('details[data-testid="more-settings"]') as HTMLDetailsElement;
const formWithMarker = (container: HTMLElement, marker: string) =>
  container.querySelector(`input[type="hidden"][name="${marker}"][value="1"]`)?.closest('form') as HTMLFormElement;

describe('5dce39eb · More settings, closed by default, in every locale', () => {
  it.each(LOCALES)('%s — one closed section holding the AI box, placement and the view configuration', (loc) => {
    const { view, errors } = mount(loc, typeData());
    const m = M(loc);
    const section = moreSettings(view.container);
    expect(section, 'the More settings section is on tab 1').not.toBeNull();
    expect(section.open, 'closed by default').toBe(false);
    expect(section.hasAttribute('open')).toBe(false);
    const summary = section.querySelector('summary')!;
    expect(summary.textContent).toContain(m.leaveConfigTypes.moreSettings.title);
    expect(section.textContent).toContain(m.leaveConfigTypes.moreSettings.hint);
    for (const marker of ['aiSensitivity', 'placement', 'essView', 'formula']) {
      const form = formWithMarker(view.container, marker);
      expect(form, `${marker} form rendered`).toBeTruthy();
      expect(section.contains(form), `${marker} lives inside More settings`).toBe(true);
    }
    expect(section.textContent).toContain(m.leave.aiSensitiveLabel);
    expect(section.textContent).toContain(m.leave.placement.sectionTitle);
    expect(section.textContent).toContain(m.leave.essView.sectionTitle);
    // The other tab-1 settings stay where they were, outside the section.
    for (const marker of ['identity', 'yearCycle', 'visibility', 'payrollImpact']) {
      const form = formWithMarker(view.container, marker);
      expect(form, `${marker} form rendered`).toBeTruthy();
      expect(section.contains(form), `${marker} stays outside More settings`).toBe(false);
    }
    // More settings is the last thing on the tab.
    const tab = view.container.querySelector('[id^="tab-identity-"]')!;
    expect(tab.lastElementChild).toBe(section);
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

describe('5dce39eb · Reason for change and Leave Unit are gone', () => {
  it('no Reason input and no Leave Unit control render on tab 1', () => {
    const { view } = mount('en', typeData());
    const tab = view.container.querySelector('[id^="tab-identity-"]')!;
    expect(tab.querySelector('[name="reason"]')).toBeNull();
    expect(tab.querySelector('[name="leaveUnitValue"]')).toBeNull();
    expect(tab.querySelector('input[name="leaveUnit"]')).toBeNull();
  });

  it("saving an Hour type's details posts neither the leaveUnit marker nor a reason, so the type stays Hour", async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    const { view } = mount('en', typeData(), action);
    const m = M('en').leave;
    const form = formWithMarker(view.container, 'identity');
    const nameInput = within(form).getByRole('textbox', { name: m.nameLabel }) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, 'Exam Release');
    await user.click(within(form).getByRole('button', { name: m.save }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: m.saveConfirmConfirm }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const fd = action.mock.calls[0][0] as FormData;
    expect([...fd.keys()].sort()).toEqual(
      ['code', 'color', 'description', 'icon', 'id', 'identity', 'name', 'paid', 'visual'].sort(),
    );
    expect(fd.get('name')).toBe('Exam Release');
    expect(fd.has('leaveUnit')).toBe(false);
    expect(fd.has('leaveUnitValue')).toBe(false);
    expect(fd.has('reason')).toBe(false);
  });
});

describe('5dce39eb · the forms under More settings keep their own Save and post what they posted before', () => {
  it('Employee Tab Placement posts placement=1 with the chosen value, the id and the stored name', async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    const { view } = mount('en', typeData(), action);
    const form = formWithMarker(view.container, 'placement');
    await user.selectOptions(form.querySelector('select[name="placementValue"]') as HTMLSelectElement, 'hidden');
    await user.click(within(form).getByRole('button', { name: M('en').leave.save, hidden: true }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const fd = action.mock.calls[0][0] as FormData;
    expect(fd.get('placement')).toBe('1');
    expect(fd.get('placementValue')).toBe('hidden');
    expect(fd.get('id')).toBe('lt-study-hours');
    expect(fd.get('name')).toBe('Study Release');
    expect(fd.has('identity')).toBe(false);
  });

  it('Employee Leave View Configuration posts essView=1 and formula=1 together with the ticked lines', async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    const { view } = mount('en', typeData(), action);
    const form = formWithMarker(view.container, 'essView');
    expect(form).toBe(formWithMarker(view.container, 'formula'));
    await user.click(within(form).getByRole('button', { name: M('en').leave.save, hidden: true }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const fd = action.mock.calls[0][0] as FormData;
    expect(fd.get('essView')).toBe('1');
    expect(fd.get('formula')).toBe('1');
    expect(fd.get('essView_taken')).toBe('on');
    expect(fd.get('essView_available')).toBe('on');
    expect(fd.has('essView_eligible')).toBe(false);
    expect(fd.get('name')).toBe('Study Release');
  });

  it('the AI box posts aiSensitivity=1 with its own Save, and nothing from the identity form', async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    const { view } = mount('en', typeData(), action);
    const form = formWithMarker(view.container, 'aiSensitivity');
    await user.click(within(form).getByRole('checkbox', { name: M('en').leave.aiSensitiveLabel, hidden: true }));
    await user.click(within(form).getByRole('button', { name: M('en').leave.save, hidden: true }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const fd = action.mock.calls[0][0] as FormData;
    expect([...fd.keys()].sort()).toEqual(['aiSensitivity', 'id', 'name']);
  });
});
