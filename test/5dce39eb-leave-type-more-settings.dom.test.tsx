/**
 * 5dce39eb · Remove unnecessary fields from Leave Entitlement step 1 — RENDERED.
 *
 * The owner-approved plan, as the administrator sees tab 1 ("The leave type"):
 *   · "Reason for change" and "Leave Unit" are gone, and the identity save posts neither the reason nor the
 *     `leaveUnit=1` marker — so saving an Hour type's details keeps it Hour (what the action then stores is pinned
 *     in test/5dce39eb-leave-type-identity-save.test.ts);
 *   · "Keep this type's name from the AI" sat in one "More settings" section at the bottom of the tab. 808b50ea
 *     (owner decision 21 Dec 2026) removed that section and drew the box under Name; e0a606e2 (owner-approved plan)
 *     removed the box and its card form too. Basic Information is the name, code, icon and colour, and the tab's one
 *     save bar (3ac01b97) counts and sends no hidden AI card;
 *   · the other tab-1 settings (leave cycle, payroll) keep their own forms.
 *
 * Mounted under the SHIPPING catalogues of all six locales with next-intl's onError collected, so a missing message
 * fails here. Fictional data only.
 */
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

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
type Catalogue = {
  admin: {
    leave: Record<string, string> & { placement: Record<string, string>; essView: Record<string, string> };
    leaveConfigTypes: { moreSettings: { title: string; hint: string }; employeeAccessNote: string };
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
    color: null,
    icon: null,
    leaveUnit: 'hour',
    yearCycleOverride: null,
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
function mount(loc: Locale, data: LeaveTypeTabsData, saveTab: SaveLeaveTypeTab = savedNothing) {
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
        sweep={{ leaveTypeName: data.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        balanceSourceOptions={[]}
        openTab="identity"
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={saveTab}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

const formWithMarker = (container: HTMLElement, marker: string) =>
  container.querySelector(`input[type="hidden"][name="${marker}"][value="1"]`)?.closest('form') as HTMLFormElement;
/** 3ac01b97 — the tab's one Save, in the bar at the bottom of the tab. */
const barSave = () =>
  within(screen.getByTestId('tab-save-bar')).getByRole('button', { name: M('en').leave.save }) as HTMLButtonElement;
type SaveSpy = ReturnType<typeof vi.fn<SaveLeaveTypeTab>>;
const saveSpy = (): SaveSpy => vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
/** The cards the bar sent, each as the FormData its form would have posted. */
const sentForms = (saveTab: SaveSpy): FormData[] =>
  saveTab.mock.calls[0][0].cards.map((card) => {
    const fd = new FormData();
    if ('entries' in card) for (const [k, v] of card.entries) fd.append(k, v);
    return fd;
  });
async function pressSave(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(barSave().disabled, 'Save is enabled once something changed').toBe(false));
  await user.click(barSave());
}

/** The retired English label and help of the removed box, as they shipped (the keys are gone from every catalogue). */
const RETIRED_AI_LABEL = "Keep this type's name from the AI";
const RETIRED_AI_HELP = 'When ticked, the AI is not told what this leave type is called';

describe('e0a606e2 (was 5dce39eb + bcf3c0ce + 808b50ea) · no More settings and no AI box, in every locale', () => {
  it.each(LOCALES)('%s — no More settings section; no AI box, line or card; no placement, view configuration or visibility', (loc) => {
    const { view, errors } = mount(loc, typeData());
    const m = M(loc);
    expect(view.container.querySelector('[data-testid="more-settings"]'), 'More settings is gone').toBeNull();
    // Its heading and hint are retired in place in the catalogues and render nowhere.
    expect(view.container.textContent).not.toContain(m.leaveConfigTypes.moreSettings.title);
    expect(view.container.textContent).not.toContain(m.leaveConfigTypes.moreSettings.hint);
    // e0a606e2 — the box, its line and its card form are gone; Basic Information is the name and code.
    expect(formWithMarker(view.container, 'aiSensitivity'), 'no AI card form').toBeFalsy();
    expect(view.container.querySelector('input[name="aiSensitive"]'), 'no AI box').toBeNull();
    expect(view.container.querySelector('input[name="aiSensitivity"]'), 'no AI marker').toBeNull();
    expect(view.container.querySelector('[data-testid="ai-sensitive-line"]'), 'no AI line').toBeNull();
    expect(view.container.querySelector('[data-testid="ai-sensitive-card"]'), 'no AI card').toBeNull();
    expect(m.leave.aiSensitiveLabel, 'the leave label key is removed').toBeUndefined();
    expect(m.leave.aiSensitiveHelp, 'the leave help key is removed').toBeUndefined();
    const basic = view.container.querySelector('[data-testid="step1-basic-info"]') as HTMLElement;
    // ea12f4c1 — with the code and the name, Entitlement Type: its two choices, the value and the confirmed number.
    const choice = 'entitlement-type-lt-study-hours';
    expect([...basic.querySelectorAll('input[name]')].map((i) => i.getAttribute('name')).sort()).toEqual(['code', choice, choice, 'entitlementType', 'name', 'noBalanceEmployees']);
    if (loc === 'en') {
      expect(view.container.textContent).not.toContain(RETIRED_AI_LABEL);
      expect(view.container.textContent).not.toContain(RETIRED_AI_HELP);
    }
    // bcf3c0ce — the three employee display settings are gone from the whole tab.
    for (const marker of ['placement', 'essView', 'formula', 'visibility']) {
      expect(formWithMarker(view.container, marker), `${marker} form is gone`).toBeFalsy();
    }
    const tab = view.container.querySelector('[id^="tab-identity-"]')!;
    for (const name of ['placementValue', 'employeeCanApply', 'essView_taken', 'formula_taken_description']) {
      expect(tab.querySelector(`[name="${name}"]`), `${name} no longer renders`).toBeNull();
    }
    expect(tab.textContent).not.toContain(m.leave.placement.sectionTitle);
    expect(tab.textContent).not.toContain(m.leave.essView.sectionTitle);
    // The one line of help that replaces them, outside the section.
    const note = screen.getByTestId('employee-access-note');
    expect(note.textContent).toBe(m.leaveConfigTypes.employeeAccessNote);
    expect(m.leaveConfigTypes.employeeAccessNote.trim()).not.toBe('');
    // a32e894e Stage 1 — the payroll card left tab 1 for the Payroll Impact tab, which is not drawn until opened.
    expect(formWithMarker(view.container, 'payrollImpact'), 'payroll card is on Payroll Impact').toBeFalsy();
    // The other tab-1 settings keep their own forms; none of them carries the AI box. 69d66f90 — the Leave Cycle is on
    // Leave Policy now, so the identity card is the one left here.
    expect(formWithMarker(view.container, 'yearCycle'), 'the Leave Cycle is on Leave Policy').toBeFalsy();
    for (const marker of ['identity']) {
      const form = formWithMarker(view.container, marker);
      expect(form, `${marker} form rendered`).toBeTruthy();
      expect(new FormData(form).has('aiSensitive'), `${marker} never posts the AI box`).toBe(false);
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('the English help line names eligibility as the one rule, and where it is read (ea12f4c1: Who is eligible is gone)', () => {
    expect(M('en').leaveConfigTypes.employeeAccessNote).toBe(
      'Employees see and can apply for this leave type when they are eligible for it. The Entitlement Table step shows who receives it, and any conditions already set.',
    );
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
    const action = saveSpy();
    const { view } = mount('en', typeData(), action);
    const m = M('en').leave;
    const form = formWithMarker(view.container, 'identity');
    const nameInput = within(form).getByRole('textbox', { name: m.nameLabel }) as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, 'Exam Release');
    await pressSave(user);
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: m.saveConfirmConfirm }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const [fd] = sentForms(action);
    expect([...fd.keys()].sort()).toEqual(
      // a32e894e Stage 1 — Description and Paid are no longer posted by this card.
      // ea12f4c1 — Entitlement Type is in it: the value, the number of employees HR confirmed, and the two choices' own group.
      ['code', 'color', 'entitlementType', `entitlement-type-${fd.get('id')}`, 'icon', 'id', 'identity', 'name', 'noBalanceEmployees', 'visual'].sort(),
    );
    expect(fd.get('name')).toBe('Exam Release');
    expect(fd.has('leaveUnit')).toBe(false);
    expect(fd.has('leaveUnitValue')).toBe(false);
    expect(fd.has('reason')).toBe(false);
  });
});

describe('e0a606e2 · the save bar counts and sends no hidden AI card', () => {
  it('a Name change is one changed card, sent alone, with no AI marker', async () => {
    const user = userEvent.setup();
    const action = saveSpy();
    const { view } = mount('en', typeData(), action);
    const m = M('en').leave;
    const identity = formWithMarker(view.container, 'identity');
    const nameInput = within(identity).getByRole('textbox', { name: m.nameLabel }) as HTMLInputElement;
    await user.type(nameInput, ' Plus');
    await waitFor(() => expect(screen.getByTestId('tab-save-bar').textContent).toContain('1 card changed'));
    await pressSave(user);
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: m.saveConfirmConfirm }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const sent = sentForms(action);
    expect(sent).toHaveLength(1);
    expect(sent[0].get('identity')).toBe('1');
    expect(sent[0].has('aiSensitivity')).toBe(false);
    expect(sent[0].has('aiSensitive')).toBe(false);
  });
});
