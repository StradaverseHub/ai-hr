/**
 * Board 0a9934e0 stage 1 (owner-approved plan) — Step 1 of a leave type holds the application rules — RENDERED.
 *
 *   · Five sections after Payroll Impact, in order: Application Limits, Leave Duration Calculation, Carry Forward,
 *     Application Timing, Application Fields. The settings MOVED (one form each, on Step 1 only); tabs 3 and 4 show a
 *     read-only line with "Edit in Step 1".
 *   · Minimum days per application (new): its own marker and message; a warning when half day is allowed and the
 *     minimum is above 0.5; no field for Emergency Leave.
 *   · Leave Duration Calculation: calendar days or working days, the ticks only for working days, a note when stored
 *     ticks are not applied, read-only once the type has applications, the statutory note for Annual and Sick.
 *   · Application Fields: Required / Optional for the attachment and the reason.
 * Harness copied from test/3ac01b97-leave-type-tab-save-bar.dom.test.tsx (shipping catalogues, onError collected).
 * Fictional data only.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { TabCardForm, type SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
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

/** Stand-in for the server-composed default table card (entitlement-tables-block.tsx): the same card, same fields. */
const defaultTableSection = (
  <TabCardForm kind="defaultTable" action={noop} className="flex flex-wrap items-end gap-3">
    <input type="hidden" name="leaveTypeId" value={LEAVE_TYPE} />
    <select name="defaultTemplateLineageId" aria-label="Default table (fictional)" defaultValue="">
      <option value="">No default (fictional)</option>
      <option value="tpl-fictional-a">Fictional Table A</option>
    </select>
  </TabCardForm>
);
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
  extra: { data?: LeaveTypeTabsData; view?: 'type' | 'policy' } = {},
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
        entitlementTablesSection={defaultTableSection}
        approvalReadoutSection={rulesSection as ReactNode}
        openTab={openTab}
        view={extra.view}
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
const identityPanel = (c: HTMLElement) => panel(c, 'identity');
const SECTIONS = [
  'step1-application-limits',
  'step1-duration-calculation',
  'step1-carry-forward',
  'step1-application-timing',
  'step1-application-fields',
] as const;

describe('0a9934e0 stage 1 · Step 1 holds the application rules, in the plan\'s order', () => {
  it.each(LOCALES)('%s — the five sections are on Step 1, in order (Payroll Impact on its own tab since a32e894e), with no missing message', (loc) => {
    const { view, errors } = mount(loc, 'identity');
    const step1 = identityPanel(view.container);
    const found = SECTIONS.map((id) => step1.querySelector(`[data-testid="${id}"]`));
    expect(found.every(Boolean), 'every section is on Step 1').toBe(true);
    for (let i = 1; i < found.length; i++) {
      expect(found[i - 1]!.compareDocumentPosition(found[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, SECTIONS[i]).toBeTruthy();
    }
    // 5bd47b9c stage 2 moved Payroll Impact to section I after these; a32e894e Stage 1 (owner-approved plan) moved it
    // off Step 1 altogether, to the Payroll Impact tab, which is not drawn until opened.
    expect(step1.querySelector('input[name="payrollImpact"]')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('each moved setting has its form on Step 1 and none on tabs 3 and 4, which show a read-only line', () => {
    const { view } = mount('en', 'identity');
    // Draw every tab, so a stray copy anywhere would be found.
    for (const tab of ['entitlement', 'application'] as const) {
      fireEvent.click(within(screen.getByRole('list', { name: en.admin.leaveConfigTypes.tabsLabel })).getByRole('button', {
        name: new RegExp(en.admin.leaveConfigTypes.tab[tab]),
      }));
    }
    // a32e894e Stage 2 — carry forward left the leave type (each entitlement table has its own): no form anywhere.
    expect(view.container.querySelector('input[type="hidden"][name="carryBlockRendered"]'), 'no carry forward form').toBeNull();
    expect(identityPanel(view.container).querySelector('[data-testid="carry-in-tables-note"]'), 'Step 1 says where it went').not.toBeNull();
    for (const marker of ['maxConsecutive', 'backdating', 'minAdvance', 'dayTypeInclusion', 'minDays', 'counting', 'applicationFields']) {
      const forms = view.container.querySelectorAll(`input[type="hidden"][name="${marker}"][value="1"]`);
      expect(forms, marker).toHaveLength(1);
      expect(identityPanel(view.container).contains(forms[0]), `${marker} is on Step 1`).toBe(true);
    }
    for (const field of ['carryForwardMax', 'maxConsecutiveDays', 'backdatingLimitDays', 'minAdvanceDays', 'requiresDocument', 'employeeRemarkRequired']) {
      for (const tab of ['entitlement', 'application'] as const) {
        expect(panel(view.container, tab).querySelector(`[name="${field}"]`), `${field} on ${tab}`).toBeNull();
      }
    }
    for (const [tab, ids] of [
      ['entitlement', ['carry-in-tables']],
      ['application', ['moved-max-consecutive', 'moved-backdating', 'moved-min-advance', 'moved-day-type-inclusion', 'moved-attachment', 'moved-reason']],
    ] as const) {
      for (const id of ids) {
        const row = panel(view.container, tab).querySelector(`[data-testid="${id}"]`) as HTMLElement;
        expect(row, id).not.toBeNull();
        expect(row.querySelector('input, select, textarea'), `${id} is read-only`).toBeNull();
      }
    }
    // The attachment details stay on tab 4.
    expect(panel(view.container, 'application').querySelector('[name="mandatoryAfterDays"]')).not.toBeNull();
  });

  it('"Edit in Step 1" opens Step 1', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'application');
    const row = panel(view.container, 'application').querySelector('[data-testid="moved-backdating"]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: R.movedEdit }));
    expect(identityPanel(view.container).hidden).toBe(false);
    expect(panel(view.container, 'application').hidden).toBe(true);
  });

  // 9fc1a7ab (Leave Configuration tabs) — Step 1 is drawn on the Leave Type tab only, so on the Leave Policy tab each
  // read-only line's "Edit in Step 1" is a link to Step 1 of this leave type there, not a step this page cannot draw.
  it('on the Leave Policy tab, "Edit in Step 1" links to Step 1 on the Leave Type tab', () => {
    const { view, errors } = mount('en', 'application', saveSpy(), { view: 'policy' });
    expect(identityPanel(view.container), 'Step 1 is not drawn on the Leave Policy tab').toBeNull();
    const href = `/admin/leave-config/types?openType=${LEAVE_TYPE}&openStep=identity#type-${LEAVE_TYPE}`;
    for (const id of ['moved-max-consecutive', 'moved-backdating', 'moved-min-advance', 'moved-day-type-inclusion', 'moved-attachment', 'moved-reason']) {
      const row = panel(view.container, 'application').querySelector(`[data-testid="${id}"]`) as HTMLElement;
      expect(row, id).not.toBeNull();
      const link = within(row).getByRole('link', { name: R.movedEdit });
      expect(link.getAttribute('href'), id).toBe(href);
      expect(within(row).queryByRole('button', { name: R.movedEdit })).toBeNull();
    }
    expect(errors).toEqual([]);
    // a32e894e Stage 2 — the rules step's carry forward line no longer points at Step 1: it says carry forward is set
    // on each entitlement table, and has nothing to edit.
    cleanup();
    const policy = mount('en', 'entitlement', saveSpy(), { view: 'policy' });
    const carry = panel(policy.view.container, 'entitlement').querySelector('[data-testid="carry-in-tables"]') as HTMLElement;
    expect(carry).not.toBeNull();
    expect(within(carry).queryByRole('link', { name: R.movedEdit })).toBeNull();
  });

  // 9fc1a7ab — the attachment hint in Application Fields names where the attachment details are from the tab the reader
  // is on: step 4 of the five steps, or step 2 of the Leave Policy tab when Step 1 is drawn on the Leave Type tab.
  it.each(LOCALES)('%s — the attachment hint names the step that holds the attachment details', (loc) => {
    const C = CATALOGUES[loc].admin as unknown as typeof en.admin;
    const R2 = C.leaveConfigTypes.step1Rules;
    const hint = (container: HTMLElement) =>
      (identityPanel(container).querySelector('[data-testid="step1-application-fields"]') as HTMLElement).textContent ?? '';
    const five = mount(loc, 'identity');
    const step4 = R2.fieldsPlaceStep.replace('{n}', '4').replace('{name}', C.leaveConfigTypes.tab.application);
    expect(hint(five.view.container)).toContain(R2.fieldsHelp.replace('{place}', step4));
    expect(five.errors).toEqual([]);
    cleanup();
    const typeTab = mount(loc, 'identity', saveSpy(), { view: 'type' });
    const step2 = R2.fieldsPlaceOtherTab
      .replace('{n}', '2')
      .replace('{name}', C.leaveConfigTypes.policyTab.application)
      .replace('{tab}', C.leaveConfigMap.item.leavePolicy);
    expect(hint(typeTab.view.container)).toContain(R2.fieldsHelp.replace('{place}', step2));
    expect(typeTab.errors).toEqual([]);
  });

  it('the read-only lines say what is stored', () => {
    const { view } = mount('en', 'application', saveSpy(), {
      data: typeData({ backdatingLimitDays: 3, requiresDocument: true, employeeRemarkRequired: false, maxConsecutiveDays: 5, maxConsecutiveUnit: 'working_days' }),
    });
    const text = (id: string) => (panel(view.container, 'application').querySelector(`[data-testid="${id}"]`) as HTMLElement).textContent;
    expect(text('moved-backdating')).toContain(R.valueDays.replace('{n}', '3'));
    expect(text('moved-min-advance')).toContain(R.valueNotSet);
    expect(text('moved-attachment')).toContain(R.required);
    expect(text('moved-reason')).toContain(R.optional);
    expect(text('moved-max-consecutive')).toContain(`5 ${en.admin.leave.conditionStep.maxConsecutiveUnitWorking}`);
  });
});

describe('0a9934e0 stage 1 · Minimum days per application', () => {
  it('posts the minimum and its own message on its own marker, beside the moved maximum', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'identity', saveTab);
    const card = cardWith(view.container, 'minDays');
    expect((identityPanel(view.container).querySelector('[data-testid="step1-application-limits"]') as HTMLElement).contains(card)).toBe(true);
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
    const { view } = mount('en', 'identity', saveSpy(), { data: typeData({ durations: ['half_day_am'] }) });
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
    const { view } = mount('en', 'identity', saveSpy(), { data: typeData({ durations: [], minDaysPerApplication: 2 }) });
    expect((cardWith(view.container, 'minDays').querySelector('input[name="minDaysPerApplication"]') as HTMLInputElement).value).toBe('2');
    expect(view.container.querySelector('[data-testid="min-days-half-day-warning"]')).toBeNull();
  });

  it('Emergency Leave has no minimum field, only the reason', () => {
    const { view } = mount('en', 'identity', saveSpy(), { data: typeData({ code: 'EMERGENCY' }) });
    expect(view.container.querySelector('input[name="minDays"]')).toBeNull();
    expect(screen.getByText(R.minDaysEmergency)).toBeTruthy();
  });
});

describe('0a9934e0 stage 1 · Leave Duration Calculation', () => {
  it('a calendar-day type hides the ticks; choosing working days shows them, and the choice posts on its marker', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'identity', saveTab, { data: typeData({ counting: 'calendar_days' }) });
    const ticks = view.container.querySelector('[data-testid="inclusion-ticks"]') as HTMLElement;
    expect(ticks.hidden).toBe(true);
    await user.click(screen.getByRole('radio', { name: R.durationWorking }));
    expect(ticks.hidden).toBe(false);
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(fieldsOf(saveTab.mock.calls[0][0].cards[0])).toMatchObject({ counting: '1', countingValue: 'working_days' });
  });

  it('says stored ticks are not applied on a calendar-day type', () => {
    const { view } = mount('en', 'identity', saveSpy(), { data: typeData({ counting: 'calendar_days', dayTypeInclusion: { restDay: true } }) });
    expect((view.container.querySelector('[data-testid="inclusion-not-applied"]') as HTMLElement).textContent).toBe(R.durationTicksNotApplied);
  });

  it('is read-only, with the reason, once the type has applications', () => {
    const { view } = mount('en', 'identity', saveSpy(), { data: typeData({ counting: 'working_days', hasApplications: true }) });
    expect(view.container.querySelector('input[name="counting"]')).toBeNull();
    const locked = view.container.querySelector('[data-testid="counting-locked"]') as HTMLElement;
    expect(locked.textContent).toContain(R.durationWorking);
    expect(locked.textContent).toContain(R.durationLocked);
    // The ticks stay editable on a working-day type.
    expect((view.container.querySelector('[data-testid="inclusion-ticks"]') as HTMLElement).hidden).toBe(false);
  });

  it('repeats the statutory note for Annual and Sick only', () => {
    const { view } = mount('en', 'identity', saveSpy(), { data: typeData({ role: 'annual' }) });
    expect(view.container.querySelector('[data-testid="duration-statutory-note"]')).not.toBeNull();
    cleanup();
    const other = mount('en', 'identity', saveSpy(), { data: typeData({ role: null }) });
    expect(other.view.container.querySelector('[data-testid="duration-statutory-note"]')).toBeNull();
  });
});

describe('0a9934e0 stage 1 · Application Fields', () => {
  it('posts Required / Optional for the attachment and the reason on its own marker', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'identity', saveTab, { data: typeData({ requiresDocument: false, employeeRemarkRequired: true }) });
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
