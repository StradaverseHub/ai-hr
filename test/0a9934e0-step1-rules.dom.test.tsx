/**
 * Board 0a9934e0 stage 1 (owner-approved plan) — the application rules have one home each — RENDERED.
 *
 *   · 69d66f90 Stage 1 moved them from Step 1 of the Leave Type tab to the Leave Policy page: Carry Forward (with the
 *     earning rules), then Application Limits, Leave Duration Calculation, Application Timing, Application Fields. Each
 *     setting has ONE form, on Leave Policy; the read-only copies and "Edit in Step 1" are gone.
 *   · Minimum days per application: its own marker and message. 54667f1a: it decides the durations, so the warning that half
 *     days would be refused is gone, and Emergency Leave has the field too, without a message (the table beside it has its own
 *     cases in test/leave-minimum-table-54667f1a.dom.test.tsx).
 *   · Leave Duration Calculation: calendar days or working days, the ticks only for working days, a note when stored
 *     ticks are not applied, read-only once the type has applications, the statutory note for Annual and Sick.
 *   · Application Fields: Required / Optional for the attachment, and the Reason setting (df384f3d: Required or Optional, and
 *     the reasons ticked; its own cases are in test/leave-type-reasons-df384f3d.dom.test.tsx).
 * Harness copied from test/3ac01b97-leave-type-tab-save-bar.dom.test.tsx (shipping catalogues, onError collected).
 * Fictional data only.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
import { nothingChanges, workflowField } from './helpers/approval-workflow-field';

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

function mount(
  loc: Locale,
  openTab: TabKey,
  saveTab: SaveLeaveTypeTab = saveSpy(),
  extra: { data?: LeaveTypeTabsData; view?: 'type' | 'policy' | 'application' } = {},
) {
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
        view={extra.view}
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={saveTab}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

const panel = (container: HTMLElement, tab: TabKey) =>
  container.querySelector(`[data-tab-save-panel="${tab}"]`) as HTMLElement;
/** The bar of the tab on screen (a tab the administrator left stays drawn, hidden, with its own bar). */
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


const R = en.admin.leaveConfigTypes.step1Rules;
/** 565e61c4 — the rules are on a tab of their own (they were the lower half of Leave Policy, 69d66f90), whose one save panel
 *  is `application`. */
const rulesPanel = (c: HTMLElement) => c.querySelector('[data-tab-save-panel="application"]') as HTMLElement;
const RULES_TAB = 'application' as const;
/** 54667f1a — the three open cards first, as the approved picture has them, then the folds; carry forward is on each
 *  entitlement table (4a310717). */
const SECTIONS = [
  'step1-application-limits',
  'step1-minimum-notice',
  'step1-duration-calculation',
  'step1-backdated-leave',
  'step1-application-fields',
] as const;

describe('0a9934e0 · 69d66f90 · the application rules are on Application Rules, in the plan\'s order', () => {
  it.each(LOCALES)('%s — the sections are on Application Rules, in order, with no missing message', (loc) => {
    const { view, errors } = mount(loc, RULES_TAB, saveSpy(), { view: 'application' });
    const rules = rulesPanel(view.container);
    const found = SECTIONS.map((id) => rules.querySelector(`[data-testid="${id}"]`));
    expect(found.every(Boolean), 'every section is on Application Rules').toBe(true);
    for (let i = 1; i < found.length; i++) {
      expect(found[i - 1]!.compareDocumentPosition(found[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, SECTIONS[i]).toBeTruthy();
    }
    expect(rules.querySelector('input[name="payrollImpact"]')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('each moved setting has exactly one form, on Application Rules, none on the Leave Type or Leave Policy tab, and no read-only copy', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { view: 'application' });
    // a32e894e Stage 2 — carry forward left the leave type (each entitlement table has its own): no form anywhere, and
    // since 4a310717 no line about it either: the Entitlement Table step is where it is set.
    expect(view.container.querySelector('input[type="hidden"][name="carryBlockRendered"]'), 'no carry forward form').toBeNull();
    expect(view.container.querySelector('[data-testid="carry-in-tables-note"], [data-testid="step1-carry-forward"]')).toBeNull();
    for (const marker of ['maxConsecutive', 'backdating', 'minAdvance', 'dayTypeInclusion', 'minDays', 'counting', 'applicationFields']) {
      const forms = view.container.querySelectorAll(`input[type="hidden"][name="${marker}"][value="1"]`);
      expect(forms, marker).toHaveLength(1);
      expect(rulesPanel(view.container).contains(forms[0]), `${marker} is on Application Rules`).toBe(true);
    }
    expect(view.container.querySelector('[data-testid^="moved-"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="carry-in-tables"]')).toBeNull();
    expect(screen.queryByRole('link', { name: R.movedEdit })).toBeNull();
    expect(screen.queryByRole('button', { name: R.movedEdit })).toBeNull();
    // The attachment details stay with the other document settings.
    expect(rulesPanel(view.container).querySelector('[name="mandatoryAfterDays"]')).not.toBeNull();
    cleanup();
    const policyTab = mount('en', 'entitlement', saveSpy(), { view: 'policy' });
    for (const field of ['maxConsecutiveDays', 'backdatingLimitDays', 'minAdvanceDays', 'minDaysPerApplication', 'countingValue', 'requiresDocumentValue', 'mandatoryAfterDays']) {
      expect(policyTab.view.container.querySelector(`[name="${field}"]`), `${field} is not on Leave Policy`).toBeNull();
    }
    expect(policyTab.view.container.querySelector('[name="yearCycleValue"]'), 'the Leave Cycle is').not.toBeNull();
    cleanup();
    const typeTab = mount('en', 'identity', saveSpy(), { view: 'type' });
    for (const field of ['carryForwardMax', 'maxConsecutiveDays', 'backdatingLimitDays', 'minAdvanceDays', 'minDaysPerApplication', 'countingValue', 'requiresDocumentValue', 'yearCycleValue']) {
      expect(typeTab.view.container.querySelector(`[name="${field}"]`), `${field} is not on the Leave Type tab`).toBeNull();
    }
  });

  // acf8325b — the document rules stand under the attachment. How to change them while it is Optional is behind the "i".
  it.each(LOCALES)('%s — the "i" beside Attachment says when its document rules are shown, and how to change them', async (loc) => {
    const C = CATALOGUES[loc].admin as unknown as typeof en.admin;
    const words = C.leaveConfigTypes.step1Rules;
    const { view, errors } = mount(loc, RULES_TAB, saveSpy(), { view: 'application' });
    const card = cardWith(view.container, 'applicationFields');
    await userEvent.click(within(card).getByRole('button', { name: C.leaveConfigTypes.moreAbout.replace('{title}', words.attachmentLabel) }));
    const said = words.fieldsHelp.replaceAll('{required}', words.required).replaceAll('{optional}', words.optional);
    expect(said).toContain(words.optional);
    expect(await screen.findByText(said)).toBeTruthy();
    expect(errors).toEqual([]);
  });
});

describe('0a9934e0 stage 1 · Minimum days per application', () => {
  it('posts the minimum and its own message on its own marker, beside the moved maximum', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', RULES_TAB, saveTab);
    const card = cardWith(view.container, 'minDays');
    expect((rulesPanel(view.container).querySelector('[data-testid="step1-application-limits"]') as HTMLElement).contains(card)).toBe(true);
    await user.type(card.querySelector('input[name="minDaysPerApplication"]') as HTMLInputElement, '1.5');
    await user.type(card.querySelector('textarea[name="customMessageMinDays"]') as HTMLTextAreaElement, 'Fictional wording');
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const { cards } = saveTab.mock.calls[0][0];
    expect(cards).toHaveLength(1);
    // 54667f1a: `minDaysDurations` says the page showed what the minimum allows; the maximums stand in the same card. A browser
    // posts the figure as the field shows it after the blur, 1.50; user-event sets a number field to the bare number.
    expect(fieldsOf(cards[0])).toMatchObject({ minDays: '1', minDaysDurations: '1', minDaysPerApplication: '1.5', customMessageMinDays: 'Fictional wording' });
  });

  it('shows the stored minimum, and a blank field where there is none', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ minDaysPerApplication: 2 }) });
    expect((cardWith(view.container, 'minDays').querySelector('input[name="minDaysPerApplication"]') as HTMLInputElement).value).toBe('2.00');
    cleanup();
    const none = mount('en', RULES_TAB);
    const input = cardWith(none.view.container, 'minDays').querySelector('input[name="minDaysPerApplication"]') as HTMLInputElement;
    expect([input.value, input.placeholder]).toEqual(['', R.minDaysPlaceholder]);
  });

  it('Emergency Leave has the field, which decides what is offered, and says that it never refuses; it has no message to write', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ code: 'EMERGENCY', minDaysPerApplication: 1 }) });
    const card = cardWith(view.container, 'minDays');
    expect((card.querySelector('input[name="minDaysPerApplication"]') as HTMLInputElement).value).toBe('1.00');
    expect(card.querySelector('[name="customMessageMinDays"]')).toBeNull();
    expect(within(card).getByText(R.minDaysEmergency)).toBeTruthy();
  });
});

describe('0a9934e0 stage 1 · Leave Duration Calculation', () => {
  // 4a310717 — the ticks keep their place, greyed out, so choosing a way to count moves nothing on the page.
  it('a calendar-day type cannot use the ticks; choosing working days makes them usable, and the choice posts on its marker', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', RULES_TAB, saveTab, { data: typeData({ counting: 'calendar_days' }) });
    const ticks = view.container.querySelector('[data-testid="inclusion-ticks"]') as HTMLElement;
    expect(ticks.hasAttribute('inert')).toBe(true);
    expect(ticks.hidden, 'greyed out in its place').toBe(false);
    // The notice has a "Count" of its own (54667f1a).
    await user.selectOptions(within(screen.getByTestId('step1-duration-calculation')).getByLabelText(R.durationCount), 'working_days');
    expect(ticks.hasAttribute('inert')).toBe(false);
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(fieldsOf(saveTab.mock.calls[0][0].cards[0])).toMatchObject({ counting: '1', countingValue: 'working_days' });
  });

  it('says stored ticks are not applied on a calendar-day type', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ counting: 'calendar_days', dayTypeInclusion: { restDay: true } }) });
    expect((view.container.querySelector('[data-testid="inclusion-not-applied"]') as HTMLElement).textContent).toBe(R.durationTicksNotApplied);
  });

  it('is read-only, with the reason, once the type has applications', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ counting: 'working_days', hasApplications: true }) });
    expect(view.container.querySelector('input[name="counting"]')).toBeNull();
    const locked = view.container.querySelector('[data-testid="counting-locked"]') as HTMLElement;
    expect(locked.textContent).toContain(R.durationWorking);
    expect(locked.textContent).toContain(R.durationLocked);
    // The ticks stay editable on a working-day type.
    expect((view.container.querySelector('[data-testid="inclusion-ticks"]') as HTMLElement).hasAttribute('inert')).toBe(false);
  });

  it('repeats the statutory note for Annual and Sick only', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ role: 'annual' }) });
    expect(view.container.querySelector('[data-testid="duration-statutory-note"]')).not.toBeNull();
    cleanup();
    const other = mount('en', RULES_TAB, saveSpy(), { data: typeData({ role: null }) });
    expect(other.view.container.querySelector('[data-testid="duration-statutory-note"]')).toBeNull();
  });
});

describe('0a9934e0 stage 1 · Application Fields', () => {
  // acf8325b — the document rules stand between them, so the attachment and the reason are a card each: one is saved without the other.
  it('posts Required / Optional for the attachment, and the Reason setting on a card of its own', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const reason = { id: '0aaaaaaa-0000-4000-8000-0000000004ac', name: 'Family matter (fictional)', active: true, ticked: true };
    const { view } = mount('en', RULES_TAB, saveTab, { data: typeData({ requiresDocument: false, employeeRemarkRequired: true, reasonOptions: [reason] }) });
    const card = cardWith(view.container, 'applicationFields');
    expect((view.container.querySelector('input[name="leaveReasonSetting"][value="required"]') as HTMLInputElement).checked).toBe(true);
    await user.click(card.querySelector('input[name="requiresDocumentValue"][value="required"]') as HTMLInputElement);
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(saveTab.mock.calls[0][0].cards.map(fieldsOf)).toEqual([
      { id: LEAVE_TYPE, name: 'Compassionate Leave', applicationFields: '1', requiresDocumentValue: 'required' },
    ]);
    await user.click(view.container.querySelector('input[name="leaveReasonSetting"][value="optional"]') as HTMLInputElement);
    await user.click(view.container.querySelector('input[name="leaveReasonSetting"][value="required"]') as HTMLInputElement);
    await user.click(view.container.querySelector('input[name="leaveReasonSetting"][value="optional"]') as HTMLInputElement);
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(2));
    expect(saveTab.mock.calls[1][0].cards.map(fieldsOf)).toEqual([{ id: LEAVE_TYPE, name: 'Compassionate Leave', leaveReasonSetting: 'optional', leaveTypeReasonIds: reason.id }]);
  });
});
