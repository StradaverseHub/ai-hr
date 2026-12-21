/**
 * 73cbffa1 · LEAVE TYPE INFORMATION, ALWAYS SHOWN, WITH COMPACT ICON AND COLOUR PICKERS — RENDERED.
 *
 * The approved plan retires the Rename toggle on tab 1 ("The leave type") and folds the separate icon/colour
 * form into the identity form:
 *   · Code, Name, Paid and Description show as soon as the type is opened (5dce39eb removed Reason for change and
 *     Leave Unit from this form, and moved the AI box to More settings);
 *   · Code · Icon · Colour theme share a row; each picker shows only the current choice and opens a small
 *     panel (same 16 icons with search, same 7 colours, plus Default);
 *   · ONE Save and ONE Discard, disabled until something changes; 3ac01b97 moved them into the tab's save bar
 *     (one Save per tab), which counts the changed cards; a Name, Code or Paid change still goes through the "Save
 *     changes?" confirmation, an icon or colour change alone does not;
 *   · the statutory code stays locked and is never posted; Archive / Delete sit in the section header,
 *     OUTSIDE the identity form.
 *
 * Mounted under the SHIPPING catalogues with next-intl's onError collected, so a missing message fails here.
 * Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
// 3ac01b97 — the tab's save bar redraws the page below the frame after a save (lib/action-navigation.ts).
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { LEAVE_COLOR_TOKENS, LEAVE_ICON_KEYS } from '../lib/leave-visual';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
type LeaveMessages = Record<string, string> & { visual: Record<string, string> & { color: Record<string, string> } };
const L = (loc: Locale) => (CATALOGUES[loc] as unknown as { admin: { leave: LeaveMessages } }).admin.leave;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const noop = () => {};

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: 'lt-study',
    name: 'Study Leave',
    code: 'STUDY_LEAVE',
    description: 'For approved professional exams (fictional).',
    paid: true,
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
    dayTypeInclusion: null,
    color: 'blue',
    icon: 'graduationcap',
    leaveUnit: 'day',
    yearCycleOverride: null,
    probationEligibility: null,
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

const savedNothing: SaveLeaveTypeTab = async () => ({ ok: true, saved: 0 });
function mount(loc: Locale, data: LeaveTypeTabsData, saveTab: SaveLeaveTypeTab = savedNothing, openTab: 'identity' | 'payroll' = 'identity') {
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
        openTab={openTab}
        updateTypeAction={noop}
        archiveTypeAction={noop}
        deleteTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={saveTab}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

/** The identity form: the one carrying the `identity=1` marker. */
const identityForm = (container: HTMLElement) =>
  container.querySelector('input[name="identity"][value="1"]')!.closest('form') as HTMLFormElement;
const hidden = (form: HTMLFormElement, name: string) =>
  (form.querySelector(`input[type="hidden"][name="${name}"]`) as HTMLInputElement | null)?.value;
/** 3ac01b97 — the tab's one Save and Discard changes, in the bar at the bottom of the tab. */
const bar = () => screen.getByTestId('tab-save-bar');
const saveBtn = (loc: Locale) => within(bar()).getByRole('button', { name: L(loc).save }) as HTMLButtonElement;
const discardBtn = (loc: Locale) => within(bar()).getByRole('button', { name: L(loc).discardChanges }) as HTMLButtonElement;
const changedText = (count: number) => (count === 1 ? '1 card changed' : `${count} cards changed`);
/** What the bar sent for its one card, as the FormData the card's form would have posted. */
const sentForm = (saveTab: ReturnType<typeof vi.fn<SaveLeaveTypeTab>>): FormData => {
  const { cards } = saveTab.mock.calls[0][0];
  expect(cards).toHaveLength(1);
  const card = cards[0];
  const fd = new FormData();
  if ('entries' in card) for (const [k, v] of card.entries) fd.append(k, v);
  return fd;
};
const iconTrigger = (form: HTMLFormElement) => form.querySelector('button[data-picker="icon"]') as HTMLButtonElement;
const colorTrigger = (form: HTMLFormElement) => form.querySelector('button[data-picker="color"]') as HTMLButtonElement;

describe('73cbffa1 · the fields are shown straight away, in every locale', () => {
  // a32e894e Stage 1 (owner-approved plan) — Paid and Description left this form: Paid is "Unpaid leave" on the
  // Payroll Impact tab (below), and a stored description is kept, unshown.
  it.each(LOCALES)('%s — Code, Name and both pickers; no Paid, Description, Reason, Leave Unit or Rename', (loc) => {
    const { view, errors } = mount(loc, typeData());
    const form = identityForm(view.container);
    const m = L(loc);
    expect(within(form).getByRole('textbox', { name: m.codeLabel })).toHaveProperty('value', 'STUDY_LEAVE');
    expect(within(form).getByRole('textbox', { name: m.nameLabel })).toHaveProperty('value', 'Study Leave');
    // 5dce39eb — Reason for change and Leave Unit are gone (their labels left the catalogues with them).
    expect(form.querySelector('[name="reason"]')).toBeNull();
    expect(form.querySelector('[name="leaveUnitValue"]')).toBeNull();
    expect(within(form).queryByRole('combobox')).toBeNull();
    expect(form.querySelector('[name="paid"]')).toBeNull();
    expect(form.querySelector('[name="description"]')).toBeNull();
    expect(within(form).queryByRole('textbox', { name: m.descriptionLabel })).toBeNull();
    // Both triggers carry their caption as accessible name; the colour one shows the chosen colour's name.
    expect(iconTrigger(form).getAttribute('aria-haspopup')).toBe('dialog');
    expect(iconTrigger(form).getAttribute('aria-expanded')).toBe('false');
    expect(colorTrigger(form).textContent).toContain(m.visual.color.blue);
    // The whole icon library is NOT on the page until asked for.
    expect(within(form).queryByRole('button', { name: 'palmtree' })).toBeNull();
    // The Rename toggle is gone.
    expect(screen.queryByRole('button', { name: /^Rename$/ })).toBeNull();
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

describe('73cbffa1 · one Save / Discard, dirty-gated (in the tab\'s save bar since 3ac01b97)', () => {
  it('Save and Discard are disabled until a field changes; Discard restores the stored values', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', typeData());
    let form = identityForm(view.container);
    const m = L('en');
    // The card has no Save or Discard of its own any more; the tab's bar has the only ones.
    expect(within(form).queryByRole('button', { name: m.save })).toBeNull();
    expect(within(form).queryByRole('button', { name: m.discardChanges })).toBeNull();
    expect(saveBtn('en').disabled).toBe(true);
    expect(discardBtn('en').disabled).toBe(true);
    expect(within(bar()).queryByText(/card(s)? changed/)).toBeNull();

    const nameInput = within(form).getByRole('textbox', { name: m.nameLabel }) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, 'Exam Leave');
    await waitFor(() => expect(saveBtn('en').disabled).toBe(false));
    expect(discardBtn('en').disabled).toBe(false);
    expect(within(bar()).getByText(changedText(1))).toBeTruthy();

    // Typing it back to the stored value is "not dirty" again — the snapshot is what is stored.
    await user.clear(nameInput);
    await user.type(nameInput, 'Study Leave');
    await waitFor(() => expect(saveBtn('en').disabled).toBe(true));

    await user.type(nameInput, ' (draft)');
    await user.click(colorTrigger(form));
    await user.click(screen.getByRole('button', { name: m.visual.color.purple }));
    expect(hidden(form, 'color')).toBe('purple');
    await waitFor(() => expect(saveBtn('en').disabled).toBe(false));

    await user.click(discardBtn('en'));
    // 5bd47b9c — Discard asks "Discard your changes to this step?" first.
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: m.discardChanges }));
    // Discard draws the tab again from what is stored.
    form = identityForm(view.container);
    expect((within(form).getByRole('textbox', { name: m.nameLabel }) as HTMLInputElement).value).toBe('Study Leave');
    expect(hidden(form, 'color')).toBe('blue');
    expect(hidden(form, 'icon')).toBe('graduationcap');
    expect(colorTrigger(form).textContent).toContain(m.visual.color.blue);
    expect(saveBtn('en').disabled).toBe(true);
    expect(within(bar()).queryByText(/card(s)? changed/)).toBeNull();
  });

  it('a Name change goes through "Save changes?" and sends identity + visual as ONE card (no leaveUnit, no reason)', async () => {
    const user = userEvent.setup();
    const saveTab = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 1 }));
    const { view } = mount('en', typeData(), saveTab);
    const form = identityForm(view.container);
    const m = L('en');
    const nameInput = within(form).getByRole('textbox', { name: m.nameLabel }) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, 'Exam Leave');
    await user.click(iconTrigger(form));
    await user.click(screen.getByRole('button', { name: 'plane' }));
    await waitFor(() => expect(saveBtn('en').disabled).toBe(false));
    await user.click(saveBtn('en'));
    expect(saveTab).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(m.saveConfirmTitle)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: m.saveConfirmConfirm }));
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(saveTab.mock.calls[0][0].leaveTypeId).toBe('lt-study');
    expect(saveTab.mock.calls[0][0].cards[0].kind).toBe('type');
    const fd = sentForm(saveTab);
    expect(fd.get('id')).toBe('lt-study');
    expect(fd.get('identity')).toBe('1');
    expect(fd.get('visual')).toBe('1');
    expect(fd.get('name')).toBe('Exam Leave');
    expect(fd.get('code')).toBe('STUDY_LEAVE');
    // 5dce39eb — the identity save leaves leave_unit and the AI mark alone, and carries no reason.
    expect(fd.has('leaveUnit')).toBe(false);
    expect(fd.has('leaveUnitValue')).toBe(false);
    expect(fd.has('reason')).toBe(false);
    expect(fd.has('aiSensitivity')).toBe(false);
    // a32e894e — nor Paid or Description: Paid is the Unpaid leave card's alone; a stored description is kept.
    expect(fd.has('paid')).toBe(false);
    expect(fd.has('description')).toBe(false);
    expect(fd.get('icon')).toBe('plane');
    expect(fd.get('color')).toBe('blue');
    // The administrator stays on the tab and is told it saved.
    await waitFor(() => expect(within(bar()).getByText(en.admin.leaveConfigTypes.saveBar.saved)).toBeTruthy());
    expect(saveBtn('en').disabled).toBe(true);
  });

  it('an icon or colour change alone saves without asking (only Name, Code and Paid ask first)', async () => {
    const user = userEvent.setup();
    const saveTab = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 1 }));
    const { view } = mount('en', typeData(), saveTab);
    const form = identityForm(view.container);
    await user.click(iconTrigger(form));
    await user.click(screen.getByRole('button', { name: 'plane' }));
    await waitFor(() => expect(saveBtn('en').disabled).toBe(false));
    await user.click(saveBtn('en'));
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(sentForm(saveTab).get('icon')).toBe('plane');
  });

  // a32e894e Stage 1 — the Paid setting is now the "Unpaid leave" box on the Payroll Impact tab. It keeps the
  // confirmation it had on tab 1.
  it('an Unpaid leave change (Payroll Impact) asks "Save changes?" first, and Cancel sends nothing', async () => {
    const user = userEvent.setup();
    const saveTab = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 1 }));
    mount('en', typeData(), saveTab, 'payroll');
    const m = L('en');
    const section = screen.getByTestId('payroll-unpaid-section');
    const unpaid = within(section).getByRole('checkbox', { name: m.unpaidLeaveLabel }) as HTMLInputElement;
    expect(unpaid.checked, 'a paid type shows Unpaid leave unticked').toBe(false);
    await user.click(unpaid);
    await waitFor(() => expect(saveBtn('en').disabled).toBe(false));
    await user.click(saveBtn('en'));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: en.components.confirmSubmit.cancel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(saveTab).not.toHaveBeenCalled();
    expect(saveBtn('en').disabled, 'the change is still there to save').toBe(false);
  });
});

describe('73cbffa1 · the compact icon picker', () => {
  it('opens a panel with the search, all 16 icons and Default; picking one closes it and returns focus', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', typeData());
    const form = identityForm(view.container);
    const m = L('en');
    const trigger = iconTrigger(form);
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const panel = screen.getByRole('dialog');
    for (const key of LEAVE_ICON_KEYS) expect(within(panel).getByRole('button', { name: key })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'graduationcap' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(panel).getByRole('searchbox', { name: m.visual.searchPlaceholder })).toBeTruthy();

    await user.click(within(panel).getByRole('button', { name: 'thermometer' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hidden(form, 'icon')).toBe('thermometer');
    expect(document.activeElement).toBe(trigger);

    // Default clears the choice ('' ⇒ null ⇒ the standard look).
    await user.click(trigger);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: m.visual.default }));
    expect(hidden(form, 'icon')).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('search filters by keyword, shows the empty state, and Enter in the search box does not submit', async () => {
    const user = userEvent.setup();
    const action = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: true, saved: 1 }));
    const { view } = mount('en', typeData(), action);
    const form = identityForm(view.container);
    const m = L('en');
    await user.click(iconTrigger(form));
    const panel = screen.getByRole('dialog');
    const search = within(panel).getByRole('searchbox');
    await user.type(search, 'sick{Enter}');
    const shown = within(panel)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'))
      .filter(Boolean);
    expect(shown.sort()).toEqual(['stethoscope', 'thermometer']);
    await user.clear(search);
    await user.type(search, 'zzzz');
    expect(within(panel).getByText(m.visual.noIcons)).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it('closes on Escape (focus back on the trigger) and on an outside click, keeping the value', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', typeData());
    const form = identityForm(view.container);
    const trigger = iconTrigger(form);
    await user.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await user.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(hidden(form, 'icon')).toBe('graduationcap');
  });
});

describe('73cbffa1 · the compact colour picker', () => {
  it('lists the same 7 colours plus Default, marks the current one, and shows only the chosen colour after', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', typeData({ color: null }));
    const form = identityForm(view.container);
    const m = L('en');
    expect(hidden(form, 'color')).toBe('');
    expect(colorTrigger(form).textContent).toContain(m.visual.default);
    await user.click(colorTrigger(form));
    const panel = screen.getByRole('dialog');
    for (const token of LEAVE_COLOR_TOKENS) {
      expect(within(panel).getByRole('button', { name: m.visual.color[token] })).toBeTruthy();
    }
    expect(within(panel).getAllByRole('button')).toHaveLength(LEAVE_COLOR_TOKENS.length + 1);
    expect(within(panel).getByRole('button', { name: m.visual.default }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(panel).getByRole('button', { name: m.visual.color.teal }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hidden(form, 'color')).toBe('teal');
    expect(colorTrigger(form).textContent).toContain(m.visual.color.teal);
  });
});

describe('73cbffa1 · guards kept', () => {
  it('a statutory type shows its code read-only and posts NO code field', () => {
    const { view } = mount('en', typeData({ id: 'lt-annual', name: 'Annual Leave', code: 'ANNUAL', role: 'annual' }));
    const form = identityForm(view.container);
    const code = within(form).getByRole('textbox', { name: L('en').codeLabel }) as HTMLInputElement;
    expect(code.readOnly).toBe(true);
    expect(code.getAttribute('name')).toBeNull();
    expect(new FormData(form).has('code')).toBe(false);
  });

  // a32e894e Stage 1 — no Archive button: Delete on every type (with records it archives, keeping history).
  it('Delete is a sibling form in the section header, never inside the identity form, with or without records', () => {
    const inUse = mount('en', typeData());
    const form = identityForm(inUse.view.container);
    expect(screen.queryByRole('button', { name: L('en').archive })).toBeNull();
    const delInUse = screen.getByRole('button', { name: L('en').delete });
    expect(form.contains(delInUse)).toBe(false);
    expect(delInUse.closest('[data-ui-card-header]')).not.toBeNull();
    cleanup();
    const unused = mount('en', typeData({ inUse: false }));
    const form2 = identityForm(unused.view.container);
    const del = screen.getByRole('button', { name: L('en').delete });
    expect(form2.contains(del)).toBe(false);
    expect(del.closest('[data-ui-card-header]')).not.toBeNull();
  });
});
