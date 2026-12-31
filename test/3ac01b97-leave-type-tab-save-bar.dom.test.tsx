/**
 * 3ac01b97 · The one Save of a leave type, on ONE of its steps — RENDERED (app/admin/leave-config/types/tab-save.tsx). 10581fd1: the
 * Save is of all the steps together; what goes across steps is in test/leave-one-save-10581fd1.dom.test.tsx.
 *
 * The owner-approved plan, as the administrator sees each step:
 *   · its only Save is in a bar above the cards (10581fd1), with "Discard Changes" beside it; no card has a Save
 *     of its own; Save is greyed out until something changes, and the bar names the step that is not saved;
 *   · Save sends every changed card in ONE call, in the order they appear, each exactly as its form posts
 *     it — a card nobody changed is not sent;
 *   · a card that fails its own check stops the save before anything is sent, and says so on the card; a card the
 *     server refuses shows the server's message on that card, and nothing is saved;
 *   · only a Name, Code or Paid change asks "Save changes?" (pinned in test/73cbffa1-leave-type-identity-pickers);
 *     no other card asks;
 *   · after saving the administrator stays on the same step and sees "Saved";
 *   · Discard Changes draws the cards again from what is stored.
 * What the server then writes is pinned in test/3ac01b97-leave-type-tab-save.test.ts.
 *
 * Mounted under the SHIPPING catalogues with next-intl's onError collected, so a missing message fails here.
 * Fictional data only.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeTabs, TAB_KEYS, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { nothingChanges, THREE_STEP, workflowField } from './helpers/approval-workflow-field';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
type TabKey = (typeof TAB_KEYS)[number];
type Messages = {
  admin: {
    leave: Record<string, string>;
    leaveConfigTypes: { tab: Record<string, string>; tabsLabel: string; tabHint: Record<string, string>; saveBar: Record<string, string> };
  };
};
const M = (loc: Locale) => CATALOGUES[loc] as unknown as Messages;
const BAR = en.admin.leaveConfigTypes.saveBar;
const notSaved = (steps: string) => `Not saved yet: ${steps}`;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  replace.mockClear();
});

const noop = () => {};
const LEAVE_TYPE = '0aaaaaaa-0000-4000-8000-0000000003ac';

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: LEAVE_TYPE,
    name: 'Compassionate Leave',
    code: 'COMPASSION_FIC',
    description: 'For a death in the family (fictional).',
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
    role: null,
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

type SaveSpy = Mock<SaveLeaveTypeTab>;
const saveSpy = (): SaveSpy => vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));

function mount(loc: Locale, openTab: TabKey, saveTab: SaveLeaveTypeTab = saveSpy(), extra: { data?: LeaveTypeTabsData } = {}) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider
      locale={loc}
      timeZone="Asia/Kuala_Lumpur"
      messages={CATALOGUES[loc]}
      onError={(e) => {
        errors.push(String((e as Error).message ?? e));
      }}
    >
      <LeaveTypeTabs
        type={extra.data ?? typeData()}
        sweep={{ leaveTypeName: 'Compassionate Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        approvalWorkflow={workflowField()}
        checkWorkflowAction={nothingChanges}
        openTab={openTab}
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={saveTab}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

/** 69d66f90 Stage 1 — each workspace tab is ONE save panel: the Leave Type sections save in `identity`, the Leave Policy
 *  section in `policy`, Application Rules in `application` (565e61c4). */
const PANEL_OF: Record<string, string> = {
  identity: 'identity', approvers: 'identity',
  entitlement: 'policy', application: 'application',
};
const panel = (container: HTMLElement, tab: TabKey) =>
  container.querySelector(`[data-tab-save-panel="${PANEL_OF[tab]}"]`) as HTMLElement;
/** The one bar on screen (each tab is one page with one bar). */
const visibleBar = () => {
  const bars = screen.getAllByTestId('tab-save-bar').filter((bar) => !bar.closest('[hidden]'));
  expect(bars, 'one tab on screen').toHaveLength(1);
  return bars[0];
};
const barSave = (loc: Locale = 'en') =>
  within(visibleBar()).getByRole('button', { name: M(loc).admin.leave.save }) as HTMLButtonElement;
const barDiscard = () => within(visibleBar()).getByRole('button', { name: en.admin.leave.discardChanges }) as HTMLButtonElement;
const cardWith = (container: HTMLElement, marker: string) =>
  container.querySelector(`input[type="hidden"][name="${marker}"][value="1"]`)!.closest('form') as HTMLFormElement;
const fieldsOf = (card: Parameters<SaveLeaveTypeTab>[0]['cards'][number]) =>
  'entries' in card ? Object.fromEntries(card.entries) : {};
async function pressSave(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(barSave().disabled, 'Save is enabled once something changed').toBe(false));
  await user.click(barSave());
}

describe('3ac01b97 · each tab has one Save, in the bar, greyed out until something changes', () => {
  it.each(TAB_KEYS)('%s — the only Save is the bar\'s; no card has a Save of its own', (tab) => {
    const { view, errors } = mount('en', tab);
    const own = panel(view.container, tab);
    expect(own, `the ${tab} tab is drawn`).toBeTruthy();
    const cards = own.querySelectorAll('form[data-tab-card]');
    expect(cards.length, 'non-vacuous: the tab has cards that take part').toBeGreaterThan(0);
    expect(own.querySelectorAll('form[data-tab-card] button[type="submit"]'), 'no card submits on its own').toHaveLength(0);
    const saves = within(own).getAllByRole('button', { name: /^Save/ });
    expect(saves, 'exactly one Save on the tab').toHaveLength(1);
    expect(visibleBar().contains(saves[0])).toBe(true);
    expect(saves[0]).toHaveProperty('disabled', true);
    expect(barDiscard().disabled).toBe(true);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it.each(LOCALES)('%s — the bar and the page\'s one line are translated, none missing', (loc) => {
    const { errors } = mount(loc, 'entitlement');
    const m = CATALOGUES[loc].admin.leaveConfigTypes as unknown as { saveBar: Record<string, string>; policyTabHint: { entitlement: string } };
    expect(visibleBar().getAttribute('aria-label')).toBe(m.saveBar.label);
    // 4a310717 — the reporter's own sentence, once, under the page's name.
    expect(screen.getByText(m.policyTabHint.entitlement)).toBeTruthy();
    if (loc === 'en') expect(m.policyTabHint.entitlement).toBe('Define how this leave type works.');
    const words = (value: unknown): string[] => (typeof value === 'object' && value ? Object.values(value).flatMap(words) : [String(value ?? '')]);
    for (const key of Object.keys(BAR)) for (const word of words(m.saveBar[key])) expect(word.trim(), `${loc} saveBar.${key}`).toBeTruthy();
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

describe('3ac01b97 · Save sends every changed card on the tab together', () => {
  it('tab 1 — two changed cards in one call, in screen order, without a confirmation; untouched cards are not sent', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'identity', saveTab);
    // 69d66f90 — the backdating rule left the Leave Type tab for Leave Policy; the second card is the
    // per-date approval of Approval, a section of the same page.
    await user.click(within(cardWith(view.container, 'partialApproval')).getByRole('checkbox', { name: en.admin.leave.perDateApprovalLabel }));
    // e0a606e2 — the AI box under Name is gone; the first card is the identity card, changed through its icon (an icon
    // change does not ask "Save changes?", only Name and Code do).
    await user.click(cardWith(view.container, 'identity').querySelector('button[data-picker="icon"]') as HTMLButtonElement);
    await user.click(screen.getByRole('button', { name: 'plane' }));
    await waitFor(() => expect(visibleBar().textContent).toContain(notSaved('Basic Information')));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const { leaveTypeId, cards } = saveTab.mock.calls[0][0];
    expect(leaveTypeId).toBe(LEAVE_TYPE);
    expect(cards.map((c) => c.kind)).toEqual(['type', 'type']);
    // Screen order: the identity card comes before Approval, and no hidden AI card is sent.
    expect(fieldsOf(cards[0])).toMatchObject({ identity: '1', visual: '1', icon: 'plane' });
    expect(fieldsOf(cards[0])).not.toHaveProperty('aiSensitivity');
    expect(cards.some((c) => 'aiSensitivity' in fieldsOf(c))).toBe(false);
    expect(fieldsOf(cards[1])).toMatchObject({ partialApproval: '1', perDateApproval: 'on', name: 'Compassionate Leave' });
    // Stays on the same tab and says so.
    await waitFor(() => expect(within(visibleBar()).getByText(BAR.saved)).toBeTruthy());
    expect(panel(view.container, 'identity').hidden).toBe(false);
    expect(barSave().disabled).toBe(true);
    expect(replace, 'the page below the frame is drawn again').toHaveBeenCalledTimes(1);
  });

  // 4a310717 — the default table is chosen on the Entitlement Table step; the rounding is this page's card of the other kind.
  it('tab 3 — the earning rules and a leave type card go in one call, each with its kind', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'entitlement', saveTab, {
      data: typeData({ rules: { entitlementRoundingMethod: 'custom', entitlementRoundingBands: [{ from: 0, to: 0.99, result: 0 }] } }),
    });
    await user.selectOptions(view.container.querySelector('select[name="entitlementRoundingMethod"]') as HTMLSelectElement, 'none');
    const negative = cardWith(view.container, 'negativeBalance');
    await user.click(negative.querySelector('input[type="checkbox"]') as HTMLInputElement);
    // Allowed needs its floor (required) — the card's own check, as before.
    await user.type(negative.querySelector('input[type="number"][name="maxNegativeBalance"]') as HTMLInputElement, '2');
    await waitFor(() => expect(visibleBar().textContent).toContain(notSaved('Leave Policy')));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const { cards } = saveTab.mock.calls[0][0];
    expect(cards.map((c) => c.kind)).toEqual(['rules', 'negativeBalance']);
    expect(fieldsOf(cards[0])).toMatchObject({ leaveTypeId: LEAVE_TYPE, earningRendered: '1', entitlementRoundingMethod: 'none' });
    expect(fieldsOf(cards[0]), 'the carry half of the row is not posted, so it is not touched').not.toHaveProperty('carryBlockRendered');
    expect(fieldsOf(cards[1])).toMatchObject({ negativeBalance: '1', allowNegativeBalanceValue: 'yes', maxNegativeBalance: '2' });
  });

  // a32e894e Stage 2 — the leave type's Carry Forward form LEFT Step 1 (carry forward is set on each entitlement table
  // now), so Step 1 has no rules card any more; a moved leave type card still saves on its own, in one call.
  it('a32e894e / 565e61c4 — Application Rules carries no carry forward rules card; a moved leave type card saves in one call', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'application', saveTab);
    expect(view.container.querySelector('input[type="hidden"][name="carryBlockRendered"]'), 'no carry forward form on the screen').toBeNull();
    fireEvent.change(cardWith(view.container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement, {
      target: { value: '5' },
    });
    await waitFor(() => expect(visibleBar().textContent).toContain(notSaved('Application Rules')));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const { cards, tab } = saveTab.mock.calls[0][0];
    // 10581fd1 — it is the Save of every step, so it names none. Only a page that was open before it still does.
    expect(tab).toBeUndefined();
    expect(cards.map((c) => c.kind)).toEqual(['type']);
    expect(fieldsOf(cards[0])).toMatchObject({ backdating: '1', backdatingLimitDays: '5' });
    // a32e894e — the backdating custom message input is gone, so the card posts none (the stored text is kept).
    expect(fieldsOf(cards[0])).not.toHaveProperty('customMessageBackdating');
  });

  it('tab 4 — two changed cards in one call; the rest of the tab is not sent', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'application', saveTab);
    await user.type(cardWith(view.container, 'minAdvance').querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '3');
    await user.click(cardWith(view.container, 'dayTypeInclusion').querySelector('input[name="dayType_restDay"]') as HTMLInputElement);
    await waitFor(() => expect(visibleBar().textContent).toContain(notSaved('Application Rules')));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const { cards } = saveTab.mock.calls[0][0];
    expect(cards).toHaveLength(2);
    expect(fieldsOf(cards[0])).toMatchObject({ minAdvance: '1', minAdvanceDays: '3', minAdvanceDayType: 'calendar_days' });
    expect(fieldsOf(cards[1])).toMatchObject({ dayTypeInclusion: '1', dayType_restDay: 'on' });
    await waitFor(() => expect(within(visibleBar()).getByText(BAR.saved)).toBeTruthy());
  });

  // ba72bef2 — the section holds the Approval Workflow field in place of the priority rules editor.
  it('Approval — the chosen workflow and the per-date approval card go in one call, each as its form posts it', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'approvers', saveTab);
    await user.click(screen.getByRole('button', { name: en.admin.leaveTypeWorkflow.label }));
    await user.click(await screen.findByRole('option', { name: THREE_STEP.name }));
    await user.click(within(cardWith(view.container, 'partialApproval')).getByRole('checkbox', { name: en.admin.leave.perDateApprovalLabel }));
    await waitFor(() => expect(visibleBar().textContent).toContain(notSaved('Basic Information')));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const { cards } = saveTab.mock.calls[0][0];
    expect(cards.map((c) => c.kind)).toEqual(['type', 'type']);
    expect(fieldsOf(cards[0])).toEqual({ id: LEAVE_TYPE, name: 'Compassionate Leave', approvalWorkflow: '1', approvalTemplateId: THREE_STEP.id });
    expect(fieldsOf(cards[1])).toMatchObject({ partialApproval: '1', perDateApproval: 'on' });
  });
});

describe('3ac01b97 · one card with a problem means nothing on the tab is saved', () => {
  it('a field out of range: nothing is sent, and that card says so', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'application', saveTab);
    // 69d66f90 — a second, valid change on the same page (backdating is on Leave Policy now).
    await user.type(cardWith(view.container, 'minAdvance').querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '3');
    const backdating = cardWith(view.container, 'backdating');
    const days = backdating.querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.click(days);
    // Below the field's min="0" — the card's own check refuses it.
    fireEvent.change(days, { target: { value: '-1' } });
    expect(days.validity.valid, 'non-vacuous: the value is out of range').toBe(false);
    await pressSave(user);
    await waitFor(() => expect(within(backdating).getByRole('alert').textContent).toBe(BAR.cardInvalid));
    expect(saveTab).not.toHaveBeenCalled();
    expect(within(visibleBar()).getByRole('alert').textContent).toBe('Nothing was saved. Correct 1 field on Application Rules.');
    expect(backdating.getAttribute('data-card-problem')).toBe('true');
    // The valid card carries no problem.
    expect(cardWith(view.container, 'minAdvance').getAttribute('data-card-problem')).toBeNull();
  });

  it('the server refuses one card: its message shows on that card, and the changes stay to fix and save again', async () => {
    const user = userEvent.setup();
    const saveTab = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: false, errors: [{ index: 1, error: 'Refused for the test (fictional).' }] }));
    const { view } = mount('en', 'application', saveTab);
    await user.type(cardWith(view.container, 'minAdvance').querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '3');
    await user.click(cardWith(view.container, 'dayTypeInclusion').querySelector('input[name="dayType_restDay"]') as HTMLInputElement);
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const refused = cardWith(view.container, 'dayTypeInclusion');
    await waitFor(() => expect(within(refused).getByRole('alert').textContent).toBe('Refused for the test (fictional).'));
    expect(within(cardWith(view.container, 'minAdvance')).queryByRole('alert')).toBeNull();
    expect(within(visibleBar()).getByRole('alert').textContent).toBe('Nothing was saved. See Application Rules.');
    expect(barSave().disabled, 'nothing was saved, so the changes are still there').toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  // 4a310717 — the tables are on the Entitlement Table step now, so the refusal says how to get to the employees it is about.
  it('employees in two tables: the bar says so and links to those employees on the Entitlement Table step', async () => {
    const user = userEvent.setup();
    const saveTab = vi.fn<SaveLeaveTypeTab>(async () => ({ ok: false, errors: [{ index: -1, error: 'Two tables (fictional).', code: 'overlap' }] }));
    const { view } = mount('en', 'application', saveTab);
    await user.type(cardWith(view.container, 'minAdvance').querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '3');
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const alert = await waitFor(() => within(visibleBar()).getByRole('alert'));
    expect(alert.textContent).toContain('Two tables (fictional).');
    expect(within(alert).getByRole('link').getAttribute('href')).toBe(
      `/admin/leave-config/types?view=tables&leaveType=${LEAVE_TYPE}&coverage=1&status=review#employee-coverage`,
    );
    expect(barSave().disabled, 'nothing was saved, so the changes are still there').toBe(false);
  });
});

describe('3ac01b97 · changes are kept until the administrator leaves the leave type', () => {
  // 69d66f90 Stage 1 — every section of a step is on the page, so a change in one section and a change in another are both on
  // screen, in one bar, which names the step once.
  it('changes in two sections of the page are kept together in the one bar', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'application');
    await user.type(cardWith(view.container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement, '5');
    await user.click(cardWith(view.container, 'dayTypeInclusion').querySelector('input[name="dayType_restDay"]') as HTMLInputElement);
    await waitFor(() => expect(visibleBar().textContent).toContain(notSaved('Application Rules')));
    expect(screen.queryByRole('list', { name: en.admin.leaveConfigTypes.tabsLabel })).toBeNull();
  });

  it('Discard Changes draws the cards again from what is stored, after "Discard your changes?"', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'application', saveSpy(), { data: typeData({ backdatingLimitDays: 3 }) });
    const input = () => cardWith(view.container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(input());
    await user.type(input(), '9');
    await waitFor(() => expect(barDiscard().disabled).toBe(false));
    await user.click(barDiscard());
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(BAR.discardConfirmTitle)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: en.admin.leave.discardChanges }));
    expect(input().value).toBe('3');
    expect(barSave().disabled).toBe(true);
    expect(visibleBar().textContent).not.toContain('Not saved yet');
  });
});

describe('5bd47b9c stage 1 · the frame around the tabs', () => {
  const T = en.admin.leaveConfigTypes;
  const editBackdating = async (user: ReturnType<typeof userEvent.setup>, container: HTMLElement, value: string) => {
    const input = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, value);
    return input;
  };

  it('no identity line and no steps here (a32e894e: the screen\'s header names the type); 10581fd1: only the sections scroll, under their bar', () => {
    const { view } = mount('en', 'identity');
    const body = within(view.container).getByTestId('leave-type-scroll-body');
    expect(within(view.container).queryByTestId('leave-type-fixed-header')).toBeNull();
    expect(within(view.container).queryByRole('list', { name: T.tabsLabel })).toBeNull();
    expect(view.container.querySelector('[aria-current="step"]')).toBeNull();
    expect(body.className).toContain('sm:overflow-y-auto');
    expect(body.className).toContain('sm:flex-1');
    // The bar stands above the part that scrolls and is no part of it, so no field is ever under it; on a phone, where the
    // page scrolls as one, it stays at the top.
    expect(body.contains(visibleBar())).toBe(false);
    expect(visibleBar().compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(visibleBar().className).toContain('max-sm:sticky max-sm:top-0');
    expect(visibleBar().className).not.toContain('bottom-0');
    expect(within(visibleBar()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Discard Changes', 'Save']);
  });

  it('10581fd1 · the page\'s own parts stand in their places around the cards: the way back in the bar, the steps below it, a message under them', () => {
    const { container } = render(
      <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en}>
        <LeaveTypeTabs
          type={typeData()}
          sweep={{ leaveTypeName: 'Compassionate Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          approvalWorkflow={workflowField()}
          checkWorkflowAction={nothingChanges}
          openTab="application"
          updateTypeAction={noop}
          setTypeRulesAction={noop}
          saveTabAction={saveSpy()}
          stepBar={<nav aria-label="steps" />}
          notice={<p>A message of the page</p>}
        />
      </NextIntlClientProvider>,
    );
    const [back, steps, message, body] = [
      within(visibleBar()).getByRole('link', { name: 'Back to Leave Settings' }), screen.getByRole('navigation', { name: 'steps' }),
      screen.getByText('A message of the page'), within(container).getByTestId('leave-type-scroll-body'),
    ];
    for (const [before, after] of [[back, barDiscard()], [barSave(), steps], [steps, message], [message, body]] as const) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(body.contains(before)).toBe(false);
    }
  });

  it('10581fd1 · Discard Changes draws the cards again where the step was scrolled to', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'application', saveSpy(), { data: typeData({ backdatingLimitDays: 3 }) });
    const body = () => within(view.container).getByTestId('leave-type-scroll-body');
    const [before, card] = [body(), cardWith(view.container, 'backdating')];
    await editBackdating(user, view.container, '9');
    before.scrollTop = 420;
    await user.click(barDiscard());
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: en.admin.leave.discardChanges }));
    expect(cardWith(view.container, 'backdating'), 'drawn again').not.toBe(card);
    expect(body(), 'the part that scrolls stays').toBe(before);
    expect(body().scrollTop).toBe(420);
  });

  it('a section with unsaved changes carries a marker on its heading, and loses it on Discard', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'application', saveSpy(), { data: typeData({ backdatingLimitDays: 3 }) });
    expect(view.container.querySelector('[data-testid="step-marker-unsaved-application"]')).toBeNull();
    await editBackdating(user, view.container, '9');
    await waitFor(() => expect(view.container.querySelector('[data-testid="step-marker-unsaved-application"]')).not.toBeNull());
    await user.click(barDiscard());
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: en.admin.leave.discardChanges }));
    await waitFor(() => expect(view.container.querySelector('[data-testid="step-marker-unsaved-application"]')).toBeNull());
  });

  it('"Keep editing" keeps the edits and the section marker', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'application', saveSpy(), { data: typeData({ backdatingLimitDays: 3 }) });
    const input = await editBackdating(user, view.container, '9');
    await waitFor(() => expect(barDiscard().disabled).toBe(false));
    await user.click(barDiscard());
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Your changes on Application Rules will be lost and the saved settings shown again.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: BAR.discardConfirmKeep }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(input.value).toBe('9');
    expect(barSave().disabled).toBe(false);
    expect(view.container.querySelector('[data-testid="step-marker-unsaved-application"]')).not.toBeNull();
  });

  it('a failed save marks its step, and the marker clears when the save goes through', async () => {
    const user = userEvent.setup();
    let fail = true;
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) =>
      fail ? { ok: false, errors: [{ index: 0, error: 'Refused for the test (fictional).' }] } : { ok: true, saved: input.cards.length },
    );
    const { view } = mount('en', 'application', saveTab, { data: typeData({ backdatingLimitDays: 3 }) });
    await editBackdating(user, view.container, '9');
    await pressSave(user);
    await waitFor(() => expect(view.container.querySelector('[data-testid="step-marker-failed-application"]')).not.toBeNull());
    expect(view.container.querySelector('[data-testid="step-marker-failed-application"]')?.textContent).toBe(T.stepFailed);
    fail = false;
    await pressSave(user);
    await waitFor(() => expect(view.container.querySelector('[data-testid="step-marker-failed-application"]')).toBeNull());
  });

  it.each(LOCALES)('%s — the step markers and the Discard question are translated', (loc) => {
    const m = M(loc).admin.leaveConfigTypes as unknown as { stepUnsaved: string; stepFailed: string; saveBar: Record<string, string> };
    for (const v of [m.stepUnsaved, m.stepFailed, m.saveBar.discardConfirmTitle, m.saveBar.discardConfirmDescription, m.saveBar.discardConfirmKeep]) {
      expect(v?.trim(), loc).toBeTruthy();
    }
  });
});
