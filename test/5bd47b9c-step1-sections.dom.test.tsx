/**
 * 5bd47b9c stage 2 (owner-approved plan) — Step 1 of a leave type in its final sections — RENDERED.
 *
 *   A Basic Information, B Visual Appearance (the one identity form, as two fieldsets; same fields and markers),
 *   C Leave Cycle — always open, at the top; then D-H the leave rules (0a9934e0) as folding sections with a
 *   one-line summary while closed; I Payroll Impact folded; J More Settings closed. A fold opens by itself when a
 *   field inside changes or a card inside reports a problem. No field, marker or payload changed.
 * 69d66f90 Stage 1 (owner-approved plan, revision 2) — A and B stay on the Leave Type page; C the Leave Cycle and the
 *   rule folds are edited on the Leave Policy page (C first, then Carry Forward with the earning rules, then the four
 *   application folds). Same sections, same summaries, same fold behaviour.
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
        sweep={{ leaveTypeName: 'Compassionate Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={{}}
        balanceSourceOptions={[]}
        approvalReadoutSection={rulesSection as ReactNode}
        openTab={openTab}
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={saveTab}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

const panel = (container: HTMLElement, tab: string) =>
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


const L = en.admin.leaveConfigTypes.step1Layout;
// a32e894e Stage 1 — I Payroll Impact left Step 1 for its own tab (Payroll Impact, with "Unpaid leave").
// 808b50ea — J More Settings is gone; its one setting is a line inside A Basic Information (pinned below).
const TYPE_ORDER = ['step1-basic-info', 'step1-visual'] as const;
// 4a310717 — in the order an application meets them; carry forward is on each entitlement table.
// 565e61c4 — the cycle is on Leave Policy; the application rules are on Application Rules.
const FOLDS = [
  'step1-application-timing',
  'step1-duration-calculation',
  'step1-application-fields',
  'step1-application-limits',
] as const;
const byId = (c: HTMLElement, id: string) => c.querySelector(`[data-testid="${id}"]`) as HTMLElement;

describe('5bd47b9c stage 2 · Step 1 in its final sections', () => {
  it.each(LOCALES)('%s — A, B on Leave Type; the cycle on Leave Policy; the application rules on Application Rules, in order; no missing message', (loc) => {
    const inOrder = (found: HTMLElement[], order: readonly string[]) => {
      expect(found.every(Boolean), `every section is drawn: ${order.join(', ')}`).toBe(true);
      for (let i = 1; i < found.length; i++) {
        expect(found[i - 1].compareDocumentPosition(found[i]) & Node.DOCUMENT_POSITION_FOLLOWING, order[i]).toBeTruthy();
      }
    };
    const type = mount(loc, 'identity');
    inOrder(TYPE_ORDER.map((id) => byId(panel(type.view.container, 'identity'), id)), TYPE_ORDER);
    for (const id of ['step1-leave-cycle', ...FOLDS]) expect(byId(type.view.container, id), `${id} is not on Leave Type`).toBeNull();
    expect(byId(type.view.container, 'step1-payroll-impact'), 'a32e894e — no payroll fold').toBeNull();
    expect(type.errors).toEqual([]);
    cleanup();
    const policy = mount(loc, 'entitlement');
    expect(byId(panel(policy.view.container, 'policy'), 'step1-leave-cycle')).toBeTruthy();
    for (const id of FOLDS) expect(byId(policy.view.container, id), `${id} is not on Leave Policy`).toBeNull();
    expect(policy.errors).toEqual([]);
    cleanup();
    const rules = mount(loc, 'application');
    inOrder(FOLDS.map((id) => byId(panel(rules.view.container, 'application'), id)), FOLDS);
    expect(byId(rules.view.container, 'step1-leave-cycle'), 'the cycle is not on Application Rules').toBeNull();
    expect(rules.errors).toEqual([]);
  });

  it('A, B and the cycle are always open; the application rules fold, closed, each with a one-line summary', () => {
    const type = mount('en', 'identity');
    for (const id of ['step1-basic-info', 'step1-visual']) {
      expect(byId(type.view.container, id).tagName, id).not.toBe('DETAILS');
    }
    expect(byId(type.view.container, 'more-settings'), '808b50ea — no More settings section').toBeNull();
    // e0a606e2 — "Keep this type's name from the AI" is no longer under Name (nor anywhere on the screen).
    expect(byId(type.view.container, 'ai-sensitive-line'), 'e0a606e2 — no AI line').toBeNull();
    cleanup();
    const policy = mount('en', 'entitlement');
    expect(byId(policy.view.container, 'step1-leave-cycle').tagName).not.toBe('DETAILS');
    cleanup();
    const { view } = mount('en', 'application', saveSpy(), {
      data: typeData({ backdatingLimitDays: 3, requiresDocument: true, sendToPayroll: true, minDaysPerApplication: 1.5 }),
    });
    for (const id of FOLDS) {
      const fold = byId(view.container, id) as HTMLDetailsElement;
      expect(fold.tagName, id).toBe('DETAILS');
      expect(fold.open, `${id} starts closed`).toBe(false);
      expect(byId(view.container, `${id}-summary`).textContent?.trim(), `${id} summary`).not.toBe('');
    }
    expect(byId(view.container, 'step1-application-limits-summary').textContent).toContain('1.5');
    expect(byId(view.container, 'step1-application-timing-summary').textContent).toContain(
      en.admin.leaveConfigTypes.step1Rules.valueDays.replace('{n}', '3'),
    );
    expect(byId(view.container, 'step1-application-fields-summary').textContent).toContain(en.admin.leaveConfigTypes.step1Rules.required);
  });

  it('a fold opens by itself when a field inside changes', () => {
    const { view } = mount('en', 'application');
    const fold = byId(view.container, 'step1-application-timing') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    fireEvent.change(fold.querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement, { target: { value: '4' } });
    expect(fold.open).toBe(true);
  });

  it('a fold opens by itself when a card inside reports a problem', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'application', saveTab);
    const fold = byId(view.container, 'step1-application-timing') as HTMLDetailsElement;
    const days = fold.querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    fireEvent.change(days, { target: { value: '-1' } });
    fold.open = false;
    fireEvent(fold, new Event('toggle'));
    await waitFor(() => expect(fold.open).toBe(false));
    await pressSave(user);
    await waitFor(() => expect(cardWith(view.container, 'backdating').getAttribute('data-card-problem')).toBe('true'));
    await waitFor(() => expect(fold.open).toBe(true));
    expect(saveTab).not.toHaveBeenCalled();
  });

  it('the identity form is still ONE card with both markers, and posts the same fields', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { view } = mount('en', 'identity', saveTab);
    const card = cardWith(view.container, 'identity');
    expect(card).toBe(cardWith(view.container, 'visual'));
    expect(byId(view.container, 'step1-basic-info').closest('form')).toBe(card);
    expect(byId(view.container, 'step1-visual').closest('form')).toBe(card);
    // a32e894e Stage 1 — Description left the card; an icon change (which asks nothing) saves the card.
    await user.click(card.querySelector('button[data-picker="icon"]') as HTMLButtonElement);
    await user.click(screen.getByRole('button', { name: 'plane' }));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const fields = fieldsOf(saveTab.mock.calls[0][0].cards[0]);
    expect(Object.keys(fields).sort()).toEqual(expect.arrayContaining(['id', 'identity', 'visual', 'name', 'icon', 'color']));
    expect(fields).not.toHaveProperty('description');
    expect(fields).not.toHaveProperty('paid');
  });

  it('Name and Code are marked required, Paid is not on Basic Information (a32e894e), and the preview follows the name', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'identity');
    const basic = byId(view.container, 'step1-basic-info');
    expect(within(basic).getAllByLabelText(L.required).length).toBeGreaterThanOrEqual(2);
    expect(basic.querySelector('[name="paid"]')).toBeNull();
    expect(byId(view.container, 'paid-switch')).toBeNull();
    const nameInput = basic.querySelector('input[name="name"]') as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, 'Fictional Renamed Leave');
    expect(byId(view.container, 'leave-visual-preview').textContent).toContain('Fictional Renamed Leave');
    expect(within(byId(view.container, 'step1-visual')).getByText(L.visualNote)).toBeTruthy();
  });

  // 4a310717 — each cycle is described once, in the list where it is chosen; the closed field names it in words.
  it('names the chosen cycle in words, and describes each cycle in the list', async () => {
    const user = userEvent.setup();
    const { view } = mount('en', 'entitlement', saveSpy(), { data: typeData({ yearCycleOverride: 'a2a' }) });
    const field = byId(view.container, 'leave-cycle-field').querySelector('[role="combobox"]') as HTMLElement;
    expect(field.textContent).toContain(en.admin.leave.subStep.yearTypeA2a);
    expect(field.textContent).not.toMatch(/\ba2a\b/);
    await user.click(field);
    const option = await screen.findByRole('option', { name: new RegExp(`^${en.admin.leave.subStep.yearTypeA2a.replace(/[()]/g, '\\$&')}`) });
    expect(option.textContent).toContain(en.admin.leave.subStep.yearTypeA2aHelp);
  });
});
