/**
 * AI-native S6b — "Keep this type's name from the AI", RENDERED on the leave type's and the claim type's own settings
 * screens, under the shipping catalogues of all six locales (next-intl's onError collected, so a missing message fails).
 *
 *   · the box shows the stored mark, and an unread mark (absent) is shown ticked, so a save never clears it by accident;
 *   · every form that carries the box also carries the `aiSensitivity=1` marker, so an unticked box posts a real "no"
 *     and a form without the box (another sub-form, a new claim item) never touches the mark;
 *   · on the leave type the box sits in its own form under the collapsed "More settings" section at the bottom of
 *     tab 1 (5dce39eb moved it there from the identity form; only its place changed), with its own marker and Save,
 *     so an identity save never touches the mark;
 *   · a claim item has its own box, posted with the item's own save.
 *
 * The pay item's box is rendered in test/ai-sensitive-pay-item-form.dom.test.tsx and the AI Centre switch in
 * test/ai-strict-disclosure-control.dom.test.tsx. Fictional data only.
 */
import type { ReactNode } from 'react';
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
import { ClaimTypePanel } from '../components/claim-type-panel';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
type Messages = Record<string, string>;
const leaveText = (loc: Locale) => (CATALOGUES[loc] as unknown as { admin: { leave: Messages } }).admin.leave;
const claimText = (loc: Locale) => (CATALOGUES[loc] as unknown as { admin: { claims: Messages } }).admin.claims;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const noop = () => {};

function leaveType(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: 'lt-hospital', name: 'Hospitalisation Leave', code: 'HOSPITAL_FIC', description: null, paid: true, archived: false,
    inUse: false, cascadeApprovalRules: [], cascadeBalanceSourceOf: [], eligibility: null, durations: null,
    requiresDocument: false, mandatoryAfterDays: null, allowedMimeTypes: null, maxDocBytes: 10 * 1024 * 1024,
    employeeRemarkRequired: false, hrRemarkRequired: false, backdatingLimitDays: null, maxDaysPerLeaveYear: null,
    maxDaysPeriod: null, maxConsecutiveDays: null, maxConsecutiveUnit: null, minAdvanceDays: null, minAdvanceDayType: null,
    customMessages: null, essViewConfig: null, formulaExplanations: null, dayTypeInclusion: null, color: null, icon: null,
    leaveUnit: 'day', yearCycleOverride: null, probationEligibility: null, visibleToEmployee: null, employeeCanApply: null,
    essPlacement: null, role: null, counting: 'working_days', perDateApproval: false, duplicateApplicationPolicy: 'allow',
    overrideRules: null, allowNegativeBalance: false, maxNegativeBalance: null, balanceSourceTypeId: null,
    allowUnpaidLeave: false, employeeCancelApproved: false, cancelNoticeDays: 0, cancelAutoApprove: false,
    cancelNotify: false, sendToPayroll: false, rules: {},
    ...over,
  };
}

function withMessages(loc: Locale, node: ReactNode) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={(e) => { errors.push(String((e as Error).message ?? e)); }}>
      {node}
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

function mountLeave(loc: Locale, data: LeaveTypeTabsData, updateTypeAction: (fd: FormData) => void = noop) {
  return withMessages(loc, (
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
  ));
}

const identityForm = (container: HTMLElement) =>
  container.querySelector('input[name="identity"][value="1"]')!.closest('form') as HTMLFormElement;
/** 5dce39eb — the AI box's own form: the one carrying the `aiSensitivity=1` marker, under More settings. */
const aiForm = (container: HTMLElement) =>
  container.querySelector('input[type="hidden"][name="aiSensitivity"][value="1"]')!.closest('form') as HTMLFormElement;
const formOfId = (container: HTMLElement, id: string) =>
  container.querySelector(`input[type="hidden"][name="id"][value="${id}"]`)!.closest('form') as HTMLFormElement;
const marker = (form: HTMLFormElement) =>
  form.querySelectorAll('input[type="hidden"][name="aiSensitivity"][value="1"]').length;

describe('S6b · the leave type\'s AI box, under More settings (5dce39eb)', () => {
  it.each(LOCALES)('%s — the box is labelled, explained, carries its marker and shows an unread mark ticked', (loc) => {
    const { view, errors } = mountLeave(loc, leaveType());
    const form = aiForm(view.container);
    const m = leaveText(loc);
    expect(m.aiSensitiveLabel?.trim()).toBeTruthy();
    expect(m.aiSensitiveHelp?.trim()).toBeTruthy();
    const box = within(form).getByRole('checkbox', { name: m.aiSensitiveLabel, hidden: true }) as HTMLInputElement;
    expect(box.name).toBe('aiSensitive');
    expect(box.checked).toBe(true);
    expect(form.textContent).toContain(m.aiSensitiveHelp);
    expect(marker(form)).toBe(1);
    // It lives in the collapsed More settings section, not in the identity form.
    const section = form.closest('details[data-testid="more-settings"]') as HTMLDetailsElement | null;
    expect(section, 'the AI form is inside More settings').not.toBeNull();
    expect(section!.open).toBe(false);
    expect(identityForm(view.container).contains(box)).toBe(false);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('shows a stored "not sensitive" unticked, and changing it no longer makes the identity section dirty', async () => {
    const user = userEvent.setup();
    const { view } = mountLeave('en', leaveType({ aiSensitive: false }));
    const m = leaveText('en');
    const box = within(aiForm(view.container)).getByRole('checkbox', { name: m.aiSensitiveLabel, hidden: true }) as HTMLInputElement;
    const identitySave = within(identityForm(view.container)).getByRole('button', { name: m.save }) as HTMLButtonElement;
    expect(box.checked).toBe(false);
    expect(identitySave.disabled).toBe(true);
    await user.click(box);
    expect(box.checked).toBe(true);
    expect(identitySave.disabled).toBe(true);
  });

  it('posts an unticked box as a real "no" (marker present, box absent) with its own Save, no identity marker', async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    const { view } = mountLeave('en', leaveType(), action);
    const form = aiForm(view.container);
    const m = leaveText('en');
    await user.click(within(form).getByRole('checkbox', { name: m.aiSensitiveLabel, hidden: true }));
    await user.click(within(form).getByRole('button', { name: m.save, hidden: true }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const fd = action.mock.calls[0][0] as FormData;
    expect(fd.get('id')).toBe('lt-hospital');
    expect(fd.get('aiSensitivity')).toBe('1');
    expect(fd.has('aiSensitive')).toBe(false);
    // The stored name is re-posted (the action always writes it) and nothing else of the identity rides along.
    expect(fd.get('name')).toBe('Hospitalisation Leave');
    expect(fd.has('identity')).toBe(false);
    expect(fd.has('visual')).toBe(false);
  });

  it('carries the marker in the AI form only, so another section\'s save (the identity one included) never touches the mark', () => {
    const { view } = mountLeave('en', leaveType());
    const forms = [...view.container.querySelectorAll('form')];
    expect(forms.length).toBeGreaterThan(0);
    const marked = forms.filter((form) => marker(form) > 0);
    expect(marked).toHaveLength(1);
    expect(marked[0]).toBe(aiForm(view.container));
    expect(marker(identityForm(view.container))).toBe(0);
    expect(identityForm(view.container).querySelector('input[name="aiSensitive"]')).toBeNull();
  });
});

function mountClaim(loc: Locale, over: { aiSensitive?: boolean; items?: { id: string; code: string; name: string; aiSensitive?: boolean }[] } = {},
  actions: { updateAction?: (fd: FormData) => void; updateItemAction?: (fd: FormData) => void } = {}) {
  return withMessages(loc, (
    <ClaimTypePanel
      id="ct-medical"
      code="MEDICAL_FIC"
      name="Medical (fictional)"
      description={null}
      defaultTaxable={false}
      requiresReceipt
      maxReceiptAgeDays={null}
      isMileage={false}
      aiSensitive={over.aiSensitive}
      items={over.items ?? [
        { id: 'ci-dental', code: 'DENTAL', name: 'Dental (fictional)', aiSensitive: true },
        { id: 'ci-parking', code: 'PARKING', name: 'Parking (fictional)', aiSensitive: false },
        { id: 'ci-unread', code: 'UNREAD', name: 'Unread mark (fictional)' },
      ]}
      formFields={[]}
      fieldKinds={[]}
      updateAction={actions.updateAction ?? noop}
      archiveAction={noop}
      deleteAction={noop}
      createItemAction={noop}
      updateItemAction={actions.updateItemAction ?? noop}
      archiveItemAction={noop}
      createFieldAction={noop}
      updateFieldAction={noop}
      moveFieldAction={noop}
      archiveFieldAction={noop}
    />
  ));
}
const expand = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { expanded: false }));

describe('S6b · the claim type and its items', () => {
  it.each(LOCALES)('%s — the type and each item show their own box, marker and stored mark; a new item has none', async (loc) => {
    const user = userEvent.setup();
    const { view, errors } = mountClaim(loc, { aiSensitive: false });
    await expand(user);
    const m = claimText(loc);
    for (const key of ['aiSensitiveLabel', 'aiSensitiveItemLabel', 'aiSensitiveHelp']) expect(m[key]?.trim(), key).toBeTruthy();
    const typeForm = formOfId(view.container, 'ct-medical');
    expect((within(typeForm).getByRole('checkbox', { name: m.aiSensitiveLabel }) as HTMLInputElement).checked).toBe(false);
    expect(within(typeForm).getByText(m.aiSensitiveHelp)).toBeTruthy();
    expect(marker(typeForm)).toBe(1);
    for (const [id, checked] of [['ci-dental', true], ['ci-parking', false], ['ci-unread', true]] as const) {
      const itemForm = formOfId(view.container, id);
      const box = within(itemForm).getByRole('checkbox', { name: m.aiSensitiveItemLabel }) as HTMLInputElement;
      expect(box.name, id).toBe('aiSensitive');
      expect(box.checked, id).toBe(checked);
      expect(marker(itemForm), id).toBe(1);
    }
    // Adding an item: it starts sensitive, so the add form carries neither box nor marker.
    const create = view.container.querySelector('input[type="hidden"][name="claimTypeId"]')!.closest('form') as HTMLFormElement;
    expect(create.querySelector('input[name="aiSensitive"]')).toBeNull();
    expect(marker(create)).toBe(0);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('shows an unread type mark ticked', async () => {
    const user = userEvent.setup();
    const { view } = mountClaim('en');
    await expand(user);
    const typeForm = formOfId(view.container, 'ct-medical');
    expect((within(typeForm).getByRole('checkbox', { name: claimText('en').aiSensitiveLabel }) as HTMLInputElement).checked).toBe(true);
  });

  it('posts the type\'s and an item\'s choice with their own saves', async () => {
    const user = userEvent.setup();
    const updateAction = vi.fn();
    const updateItemAction = vi.fn();
    const { view } = mountClaim('en', {}, { updateAction, updateItemAction });
    await expand(user);
    const m = claimText('en');
    const typeForm = formOfId(view.container, 'ct-medical');
    await user.click(within(typeForm).getByRole('checkbox', { name: m.aiSensitiveLabel }));
    await user.click(within(typeForm).getByRole('button', { name: m.save }));
    await waitFor(() => expect(updateAction).toHaveBeenCalledTimes(1));
    const typeFd = updateAction.mock.calls[0][0] as FormData;
    expect(typeFd.get('id')).toBe('ct-medical');
    expect(typeFd.get('aiSensitivity')).toBe('1');
    expect(typeFd.has('aiSensitive')).toBe(false);

    const itemForm = formOfId(view.container, 'ci-parking');
    await user.click(within(itemForm).getByRole('checkbox', { name: m.aiSensitiveItemLabel }));
    await user.click(within(itemForm).getByRole('button', { name: m.save }));
    await waitFor(() => expect(updateItemAction).toHaveBeenCalledTimes(1));
    const itemFd = updateItemAction.mock.calls[0][0] as FormData;
    expect(itemFd.get('id')).toBe('ci-parking');
    expect(itemFd.get('aiSensitivity')).toBe('1');
    expect(itemFd.get('aiSensitive')).toBe('on');
    expect(updateAction).toHaveBeenCalledTimes(1);
  });
});
