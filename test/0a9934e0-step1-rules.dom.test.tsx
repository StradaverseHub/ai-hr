/**
 * Board 0a9934e0 stage 1 (owner-approved plan) — the application rules have one home each — RENDERED.
 *
 *   · 69d66f90 Stage 1 moved them from Step 1 of the Leave Type tab to the Leave Policy page: Carry Forward (with the
 *     earning rules), then Application Limits, Leave Duration Calculation, Application Timing, Application Fields. Each
 *     setting has ONE form, on Leave Policy; the read-only copies and "Edit in Step 1" are gone.
 *   · Minimum days per application (new): its own marker and message; a warning when half day is allowed and the
 *     minimum is above 0.5; no field for Emergency Leave.
 *   · Leave Duration Calculation: calendar days or working days, the ticks only for working days, a note when stored
 *     ticks are not applied, read-only once the type has applications, the statutory note for Annual and Sick.
 *   · Application Fields: Required / Optional for the attachment and the reason.
 * Harness copied from test/3ac01b97-leave-type-tab-save-bar.dom.test.tsx (shipping catalogues, onError collected).
 * Fictional data only.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
// Tab 5's rules editor imports its server actions; inside the tab it never calls them (the bar saves).
vi.mock('../app/admin/leave-config/types/approval-rules-actions', () => ({
  saveLeaveTypeApprovalRulesAction: vi.fn(),
  convertLeaveApprovalAssignmentsAction: vi.fn(),
  previewLeaveTypeApprovalAction: vi.fn(),
  searchLeaveRuleEmployeesAction: vi.fn(async () => ({ ok: true, value: { rows: [], more: false } })),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeTabs, TAB_KEYS, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import {
  LeaveTypeApprovalRules,
  type ApprovalRulesEditorData,
  type LeaveRuleRowData,
} from '../app/admin/leave-config/types/approval-rules-editor';
import type { ApprovalPreviewLabels } from '../app/admin/leave-config/approval-chains/labels';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
type TabKey = (typeof TAB_KEYS)[number];
type Messages = {
  admin: {
    leave: Record<string, string>;
    leaveConfigTypes: { tab: Record<string, string>; tabsLabel: string; tabHint: Record<string, string>; saveBar: Record<string, string> };
  };
  leaveApprovalRules: Record<string, string>;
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
const COMPANY = '0bbbbbbb-0000-4000-8000-0000000003ac';
const TPL = '0ddddddd-0000-4000-8000-0000000003ac';
const LINEAGE = '0eeeeeee-0000-4000-8000-0000000003ac';

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: LEAVE_TYPE,
    name: 'Compassionate Leave',
    code: 'COMPASSION_FIC',
    description: 'For a death in the family (fictional).',
    paid: true,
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
    color: null,
    icon: null,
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

const rulesData: ApprovalRulesEditorData = {
  active: true,
  adminCompanyIds: [COMPANY],
  companies: [{ id: COMPANY, name: 'Fictional Harbour Sdn Bhd' }],
  departments: [],
  businessUnits: [], grades: [], gradeGroups: [], positions: [], divisions: [], profileFields: {},
  templates: [{ id: TPL, name: 'Fictional HR only', summary: 'HR Admin', active: true, isTenantDefault: true }],
  employees: [],
  fallbackSummary: 'HR Admin',
  previewLabels: {} as ApprovalPreviewLabels,
};
const RULES: LeaveRuleRowData[] = [
  { lineageId: LINEAGE, version: 2, priority: 10, companyIds: [COMPANY], criteria: {}, minDays: 3, maxDays: null, templateId: TPL },
];
const rulesSection = <LeaveTypeApprovalRules leaveTypeId={LEAVE_TYPE} rules={RULES} data={rulesData} />;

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
        sweep={{ leaveTypeName: 'Compassionate Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={{}}
        balanceSourceOptions={[]}
        approvalReadoutSection={rulesSection as ReactNode}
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
/** 4a310717 — in the order an application meets them; carry forward is on each entitlement table. */
const SECTIONS = [
  'step1-application-timing',
  'step1-duration-calculation',
  'step1-application-fields',
  'step1-application-limits',
] as const;

describe('0a9934e0 · 69d66f90 · the application rules are on Application Rules, in the plan\'s order', () => {
  it.each(LOCALES)('%s — the four sections are on Application Rules, in order, with no missing message', (loc) => {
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

  // 69d66f90 — the attachment details are in the Supporting document card further down the same page.
  it.each(LOCALES)('%s — the attachment hint names the card that holds the attachment details', (loc) => {
    const C = CATALOGUES[loc].admin as unknown as typeof en.admin;
    const { view, errors } = mount(loc, RULES_TAB, saveSpy(), { view: 'application' });
    const hint = (rulesPanel(view.container).querySelector('[data-testid="step1-application-fields"]') as HTMLElement).textContent ?? '';
    expect(hint).toContain(C.leaveConfigTypes.step1Rules.fieldsHelp.replace('{place}', C.leave.documentSectionTitle));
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
    expect(fieldsOf(cards[0])).toMatchObject({ minDays: '1', minDaysPerApplication: '1.5', customMessageMinDays: 'Fictional wording' });
  });

  it('warns that half days will be refused when half day is allowed and the minimum is above 0.5', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ durations: ['half_day_am'] }) });
    const input = cardWith(view.container, 'minDays').querySelector('input[name="minDaysPerApplication"]') as HTMLInputElement;
    expect(view.container.querySelector('[data-testid="min-days-half-day-warning"]')).toBeNull();
    await user.type(input, '0.5');
    expect(view.container.querySelector('[data-testid="min-days-half-day-warning"]'), 'exactly half a day is allowed').toBeNull();
    await user.clear(input);
    await user.type(input, '1');
    const warning = view.container.querySelector('[data-testid="min-days-half-day-warning"]') as HTMLElement;
    expect(warning.textContent).toBe(R.halfDayWarning.replace('{min}', '1'));
  });

  it('no warning when half day is not allowed, and none for a stored minimum without half days', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ durations: [], minDaysPerApplication: 2 }) });
    expect((cardWith(view.container, 'minDays').querySelector('input[name="minDaysPerApplication"]') as HTMLInputElement).value).toBe('2');
    expect(view.container.querySelector('[data-testid="min-days-half-day-warning"]')).toBeNull();
  });

  it('Emergency Leave has no minimum field, only the reason', () => {
    const { view } = mount('en', RULES_TAB, saveSpy(), { data: typeData({ code: 'EMERGENCY' }) });
    expect(view.container.querySelector('input[name="minDays"]')).toBeNull();
    expect(screen.getByText(R.minDaysEmergency)).toBeTruthy();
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
    await user.click(screen.getByRole('radio', { name: R.durationWorking }));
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
  it('posts Required / Optional for the attachment and the reason on its own marker', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', RULES_TAB, saveTab, { data: typeData({ requiresDocument: false, employeeRemarkRequired: true }) });
    const card = cardWith(view.container, 'applicationFields');
    expect((card.querySelector('input[name="employeeRemarkRequiredValue"][value="required"]') as HTMLInputElement).checked).toBe(true);
    await user.click(card.querySelector('input[name="requiresDocumentValue"][value="required"]') as HTMLInputElement);
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(fieldsOf(saveTab.mock.calls[0][0].cards[0])).toMatchObject({
      applicationFields: '1',
      requiresDocumentValue: 'required',
      employeeRemarkRequiredValue: 'required',
    });
  });
});
