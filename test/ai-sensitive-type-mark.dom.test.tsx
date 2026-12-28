/**
 * AI-native S6b — "Keep this type's name from the AI", RENDERED on the claim type's own settings screen (and, since
 * e0a606e2, proven absent from the leave type's), under the shipping catalogues of all six locales (next-intl's onError collected, so a missing message fails).
 *
 *   · the box shows the stored mark, and an unread mark (absent) is shown ticked, so a save never clears it by accident;
 *   · every form that carries the box also carries the `aiSensitivity=1` marker, so an unticked box posts a real "no"
 *     and a form without the box (another sub-form, a new claim item) never touches the mark;
 *   · e0a606e2 (owner-approved plan) removed the leave type's box, its line under Name and its card form: the stored
 *     mark is kept and still read by every AI turn, but nothing on the leave type screen shows or posts it (what the
 *     server does with a stale post is pinned in test/5dce39eb-leave-type-identity-save.test.ts);
 *   · a claim item has its own box, posted with the item's own save.
 *
 * The pay item's box is rendered in test/ai-sensitive-pay-item-form.dom.test.tsx and the AI Centre switch in
 * test/ai-strict-disclosure-control.dom.test.tsx. Fictional data only.
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// 3ac01b97 — the tab's save bar redraws the page below the frame after a save (lib/action-navigation.ts).
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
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
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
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
    id: 'lt-hospital', name: 'Hospitalisation Leave', code: 'HOSPITAL_FIC', description: null, paid: true,
    durations: null,
    requiresDocument: false, mandatoryAfterDays: null, allowedMimeTypes: null, maxDocBytes: 10 * 1024 * 1024,
    employeeRemarkRequired: false, hrRemarkRequired: false, backdatingLimitDays: null, maxDaysPerLeaveYear: null,
    maxDaysPeriod: null, maxConsecutiveDays: null, maxConsecutiveUnit: null, minAdvanceDays: null, minAdvanceDayType: null,
    customMessages: null, dayTypeInclusion: null, color: null, icon: null,
    leaveUnit: 'day', yearCycleOverride: null,
    role: null, counting: 'working_days', perDateApproval: false, duplicateApplicationPolicy: 'allow',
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

const savedNothing: SaveLeaveTypeTab = async () => ({ ok: true, saved: 0 });
function mountLeave(loc: Locale, data: LeaveTypeTabsData, saveTab: SaveLeaveTypeTab = savedNothing) {
  return withMessages(loc, (
    <LeaveTypeTabs
      type={data}
      sweep={{ leaveTypeName: data.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
      checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
      balanceSourceOptions={[]}
      openTab="identity"
      updateTypeAction={noop}
      setTypeRulesAction={noop}
      saveTabAction={saveTab}
    />
  ));
}
const formOfId = (container: HTMLElement, id: string) =>
  container.querySelector(`input[type="hidden"][name="id"][value="${id}"]`)!.closest('form') as HTMLFormElement;
const marker = (form: HTMLFormElement) =>
  form.querySelectorAll('input[type="hidden"][name="aiSensitivity"][value="1"]').length;

describe('e0a606e2 · the leave type has no AI box (the stored mark stays, unseen)', () => {
  it.each(LOCALES)('%s — no box, line, help, card or marker anywhere on the leave type, and its keys are removed', (loc) => {
    const { view, errors } = mountLeave(loc, leaveType());
    const m = leaveText(loc);
    expect(m.aiSensitiveLabel, 'admin.leave.aiSensitiveLabel is removed').toBeUndefined();
    expect(m.aiSensitiveHelp, 'admin.leave.aiSensitiveHelp is removed').toBeUndefined();
    expect(view.container.querySelector('input[name="aiSensitive"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="ai-sensitive-line"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="ai-sensitive-card"]')).toBeNull();
    // No form on the tab carries the marker, so no save from it can touch the mark.
    const forms = [...view.container.querySelectorAll('form')];
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.filter((form) => marker(form) > 0)).toHaveLength(0);
    // The claim type keeps its own box (D3), so its label is still shipped, and the leave type does not draw it.
    expect(view.container.textContent).not.toContain(claimText(loc).aiSensitiveLabel);
    expect(errors, errors.join('\n')).toEqual([]);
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
