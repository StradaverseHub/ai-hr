/**
 * Board 69d66f90 Stage 1 (owner-approved plan, revision 2) — Leave Type and Leave Policy are each ONE page — RENDERED.
 *
 *   · No step buttons on either tab: no "tabs" list, no aria-current="step"; every section is on the page, in the plan's
 *     order (Leave Type: Basic Information, Visual Appearance, Who is eligible, Who approves it; Leave Policy since board
 *     4a310717: the six boxes Leave Cycle, Earning Method, Entitlement Rounding, Balance Deduction Source, Negative Balance
 *     and UPL Rules, then the folded Application Rules).
 *   · 4a310717: how much leave employees receive is not on Leave Policy. No table, count, default table or carry forward is
 *     drawn there, none is posted by its Save, and Review & Activate is a page of its own.
 *   · The Leave Cycle and the rule sections are edited on Leave Policy, once; the read-only copies and "Edit in Step 1"
 *     are gone, and the Leave Type tab draws none of them.
 *   · One Save per tab: changed cards in different sections go in ONE call (`tab: 'policy'`), in screen order; a refused
 *     card is outlined, its section heading carries the failed dot, nothing is reported saved; unsaved dots sit on the
 *     section headings; Discard asks "Discard your changes on this tab?" and redraws every section from what is stored.
 *   · Name and Code still ask "Save changes?".
 *   · A link to a place on the page scrolls there without leaving the page and unfolds it; `openTab` (Review & Activate's
 *     links, an old or saved `?openStep=` address) does the same.
 *   · The page draws 19 card forms on Leave Policy, one fewer than LEAVE_TYPE_TAB_MAX_CARDS allows.
 * Harness copied from test/0a9934e0-step1-rules.dom.test.tsx. Fictional data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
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

import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import {
  LeaveTypeApprovalRules,
  type ApprovalRulesEditorData,
  type LeaveRuleRowData,
} from '../app/admin/leave-config/types/approval-rules-editor';
import type { ApprovalPreviewLabels } from '../app/admin/leave-config/approval-chains/labels';
import type { LeaveWorkspaceSection } from '../lib/leave-configuration-tabs';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const T = en.admin.leaveConfigTypes;
const BAR = T.saveBar;

const noop = () => {};
const LEAVE_TYPE = '0aaaaaaa-0000-4000-8000-00000069d66f';
const COMPANY = '0bbbbbbb-0000-4000-8000-00000069d66f';
const TPL = '0ddddddd-0000-4000-8000-00000069d66f';
const LINEAGE = '0eeeeeee-0000-4000-8000-00000069d66f';

let scrolled: Element[] = [];
beforeEach(() => {
  scrolled = [];
  // jsdom has no layout: record what the page asks to scroll into view.
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    scrolled.push(this);
  }) as unknown as Element['scrollIntoView'];
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  replace.mockClear();
});

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: LEAVE_TYPE,
    name: 'Fictional Study Leave',
    code: 'STUDY_FIC',
    description: null,
    paid: true,
    aiSensitive: true,
    eligibility: null,
    durations: null,
    requiresDocument: false,
    mandatoryAfterDays: null,
    allowedMimeTypes: null,
    maxDocBytes: 10 * 1024 * 1024,
    employeeRemarkRequired: false,
    hrRemarkRequired: false,
    backdatingLimitDays: 3,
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
    yearCycleOverride: 'c2c',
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
/** Links to places on the page, as any part of it may draw them (`data-leave-section`). */
const placeLinks = (
  <>
    <a href={`/admin/leave-config/policy?leaveType=${LEAVE_TYPE}&openStep=applicationLimits`} data-leave-section="applicationLimits">
      Fix limits (fictional)
    </a>
    <a href={`/admin/leave-config/entitlement-tables?leaveType=${LEAVE_TYPE}`}>Fix tables (fictional)</a>
  </>
);

type SaveSpy = Mock<SaveLeaveTypeTab>;
const saveSpy = (): SaveSpy => vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));

function mount(
  view: 'type' | 'policy',
  opts: { loc?: Locale; saveTab?: SaveLeaveTypeTab; data?: LeaveTypeTabsData; openTab?: LeaveWorkspaceSection } = {},
) {
  const loc = opts.loc ?? 'en';
  const errors: string[] = [];
  const rendered = render(
    <NextIntlClientProvider
      locale={loc}
      timeZone="Asia/Kuala_Lumpur"
      messages={CATALOGUES[loc]}
      onError={(e) => {
        errors.push(String((e as Error).message ?? e));
      }}
    >
      <LeaveTypeTabs
        type={opts.data ?? typeData()}
        sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={{}}
        balanceSourceOptions={[]}
        approvalReadoutSection={view === 'type' ? (rulesSection as ReactNode) : null}
        openTab={opts.openTab}
        view={view}
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={opts.saveTab ?? saveSpy()}
      />
      {placeLinks}
    </NextIntlClientProvider>,
  );
  return { container: rendered.container, errors };
}

const bar = () => {
  const bars = screen.getAllByTestId('tab-save-bar');
  expect(bars, 'one Save bar on the tab').toHaveLength(1);
  return bars[0];
};
const barSave = () => within(bar()).getByRole('button', { name: en.admin.leave.save }) as HTMLButtonElement;
const barDiscard = () => within(bar()).getByRole('button', { name: en.admin.leave.discardChanges }) as HTMLButtonElement;
const cardWith = (container: HTMLElement, marker: string) =>
  container.querySelector(`input[type="hidden"][name="${marker}"][value="1"]`)!.closest('form') as HTMLFormElement;
const fieldsOf = (card: Parameters<SaveLeaveTypeTab>[0]['cards'][number]) => ('entries' in card ? Object.fromEntries(card.entries) : {});
const inOrder = (els: (Element | null)[], names: readonly string[]) => {
  els.forEach((el, i) => expect(el, `${names[i]} is drawn`).not.toBeNull());
  for (let i = 1; i < els.length; i++) {
    expect(els[i - 1]!.compareDocumentPosition(els[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `${names[i - 1]} before ${names[i]}`).toBeTruthy();
  }
};
const marker = (container: HTMLElement, kind: 'unsaved' | 'failed', section: string) =>
  container.querySelector(`[data-testid="step-marker-${kind}-${section}"]`);
async function pressSave(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(barSave().disabled, 'Save is enabled once something changed').toBe(false));
  await user.click(barSave());
}
/** The mock-up's order (4a310717 revision 2): the six boxes, then the folded application rules. */
const POLICY_BOXES = ['step1-leave-cycle', 'earning-method-box', 'entitlement-rounding-box', 'policy-balance-source', 'policy-negative-balance', 'policy-unpaid-leave'] as const;
const POLICY_FOLDS = [
  'step1-application-timing',
  'step1-duration-calculation',
  'step1-application-fields',
  'step1-allowed-durations',
  'step1-supporting-document',
  'step1-application-limits',
  'step1-duplicate-applications',
  'step1-cancellation',
] as const;
const POLICY_ORDER = [...POLICY_BOXES, ...POLICY_FOLDS] as const;
/** The marker of every card on Leave Policy, in screen order: what one Save may write. */
const POLICY_CARDS = [
  'yearCycle', 'earningRendered', 'balanceSource', 'negativeBalance', 'allowUpl', 'minAdvance', 'backdating', 'counting', 'dayTypeInclusion',
  'applicationFields', 'applyNotice', 'durations', 'document', 'minDays', 'maxConsecutive', 'applicationLimits', 'overrideRules', 'duplicatePolicy',
  'cancelApproved',
] as const;

describe('69d66f90 · no step buttons; every section on the page, in the plan\'s order', () => {
  it.each(LOCALES)('%s — Leave Type: Basic Information, Visual Appearance, Who is eligible, Who approves it; no rule sections', (loc) => {
    const { container, errors } = mount('type', { loc });
    expect(container.querySelector('[aria-current="step"]'), 'no step buttons').toBeNull();
    expect(screen.queryByRole('list', { name: CATALOGUES[loc].admin.leaveConfigTypes.tabsLabel })).toBeNull();
    const sections = [...container.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section'));
    expect(sections).toEqual(['identity', 'eligibility', 'approvers']);
    inOrder(
      ['step1-basic-info', 'ai-sensitive-line', 'step1-visual'].map((id) => container.querySelector(`[data-testid="${id}"]`)),
      ['basic', 'ai line', 'visual'],
    );
    // The AI line stays one line under Name (owner decision D1).
    const basic = container.querySelector('[data-testid="step1-basic-info"]')!;
    expect(basic.contains(container.querySelector('[data-testid="ai-sensitive-line"]'))).toBe(true);
    // The Leave Cycle and the rule sections are not on this tab any more.
    for (const id of POLICY_ORDER) expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    for (const name of ['yearCycle', 'minDays', 'maxConsecutive', 'counting', 'dayTypeInclusion', 'backdating', 'minAdvance', 'applicationFields']) {
      expect(container.querySelector(`input[name="${name}"]`), name).toBeNull();
    }
    bar();
    expect(errors).toEqual([]);
  });

  it.each(LOCALES)('%s — Leave Policy: exactly the six boxes, then exactly the eight folded application rules', (loc) => {
    const { container, errors } = mount('policy', { loc });
    expect(container.querySelector('[aria-current="step"]'), 'no step buttons').toBeNull();
    expect(screen.queryByRole('list', { name: CATALOGUES[loc].admin.leaveConfigTypes.tabsLabel })).toBeNull();
    const sections = [...container.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section'));
    expect(sections).toEqual(['entitlement', 'application']);
    inOrder(POLICY_ORDER.map((id) => container.querySelector(`[data-testid="${id}"]`)), POLICY_ORDER);
    // Nothing else: every box stands in the first section, every fold in the second, all closed.
    const boxes = [...container.querySelectorAll('[data-step-section="entitlement"] section')].map((el) => el.getAttribute('data-testid'));
    expect(boxes).toEqual([...POLICY_BOXES]);
    const folds = [...container.querySelectorAll<HTMLDetailsElement>('[data-step-section="application"] details')];
    expect(folds.map((el) => el.getAttribute('data-testid'))).toEqual([...POLICY_FOLDS]);
    expect(folds.filter((el) => el.open)).toEqual([]);
    // Each fold says in one line what is set, so nothing has to be opened to read it.
    for (const fold of folds) {
      expect(fold.querySelector(`summary [data-testid="${fold.dataset.testid}-summary"]`)?.textContent?.trim(), fold.dataset.testid).toBeTruthy();
    }
    // The one Save bar comes after the last rule, at the foot of the card.
    expect(folds.at(-1)!.compareDocumentPosition(bar()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The Leave Type tab's sections are not drawn here.
    expect(container.querySelector('input[name="identity"]')).toBeNull();
    expect(container.querySelector('input[name="eligibility"]')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('every moved setting has exactly one form, on Leave Policy, and no read-only copy or "Edit in Step 1" is left', () => {
    const { container } = mount('policy');
    for (const name of ['yearCycle', 'minDays', 'maxConsecutive', 'counting', 'dayTypeInclusion', 'backdating', 'minAdvance', 'applicationFields']) {
      expect(container.querySelectorAll(`input[type="hidden"][name="${name}"][value="1"]`), name).toHaveLength(1);
    }
    expect(container.querySelector('[data-testid^="moved-"]')).toBeNull();
    expect(container.textContent).not.toContain(T.step1Rules.movedEdit);
  });

  it('draws 19 card forms on Leave Policy, in screen order; the server accepts 20 in one Save (LEAVE_TYPE_TAB_MAX_CARDS)', () => {
    const { container } = mount('policy');
    const forms = [...container.querySelectorAll<HTMLFormElement>('form[data-tab-card]')];
    expect(forms.map((form) => POLICY_CARDS.find((name) => form.querySelector(`input[type="hidden"][name="${name}"][value="1"]`)))).toEqual([...POLICY_CARDS]);
    expect(forms).toHaveLength(19);
  });

  it('4a310717 — draws and posts nothing about tables, counts, the default table, carry forward or Review & Activate', () => {
    const { container } = mount('policy');
    for (const id of ['policy-tables', 'step1-carry-forward', 'carry-in-tables', 'carry-in-tables-note', 'leave-policy-review', 'default-table-card']) {
      expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    }
    for (const place of ['tables', 'carry', 'review']) expect(document.getElementById(`section-${place}-${LEAVE_TYPE}`), place).toBeNull();
    const posted = new Set([...container.querySelectorAll('form[data-tab-card]')].flatMap((form) => [...new FormData(form as HTMLFormElement).keys()]));
    expect(posted.size, 'non-vacuous').toBeGreaterThan(20);
    expect([...posted].filter((name) => /carry|default|table|serviceBand|maxBalance|template/i.test(name))).toEqual([]);
  });
});

describe('69d66f90 · one Save for the whole tab', () => {
  it('saves changed cards from different sections in ONE call, in screen order, as the Leave Policy tab', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { container } = mount('policy', { saveTab });
    const negative = cardWith(container, 'negativeBalance');
    await user.click(negative.querySelector('input[type="checkbox"]') as HTMLInputElement);
    // A negative balance needs its limit: the field is required once it is allowed, as before.
    await user.type(negative.querySelector('input[type="number"][name="maxNegativeBalance"]') as HTMLInputElement, '2');
    await user.selectOptions(cardWith(container, 'allowUpl').querySelector('select[name="allowUnpaidLeaveValue"]') as HTMLSelectElement, 'yes');
    const backdating = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating);
    await user.type(backdating, '7');
    await waitFor(() => expect(bar().textContent).toContain('3 cards changed'));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const input = saveTab.mock.calls[0][0];
    expect(input.tab).toBe('policy');
    expect(input.leaveTypeId).toBe(LEAVE_TYPE);
    expect(input.cards.map((c) => c.kind)).toEqual(['type', 'type', 'type']);
    expect(fieldsOf(input.cards[0])).toMatchObject({ negativeBalance: '1', allowNegativeBalanceValue: 'yes', maxNegativeBalance: '2' });
    expect(fieldsOf(input.cards[1])).toMatchObject({ allowUpl: '1', allowUnpaidLeaveValue: 'yes' });
    expect(fieldsOf(input.cards[2])).toMatchObject({ backdating: '1', backdatingLimitDays: '7' });
    await waitFor(() => expect(bar().textContent).toContain(BAR.saved));
  });

  it('unsaved dots sit on the section headings that hold a change', async () => {
    const user = userEvent.setup();
    const { container } = mount('policy');
    expect(marker(container, 'unsaved', 'entitlement')).toBeNull();
    expect(marker(container, 'unsaved', 'application')).toBeNull();
    await user.selectOptions(cardWith(container, 'allowUpl').querySelector('select[name="allowUnpaidLeaveValue"]') as HTMLSelectElement, 'yes');
    await waitFor(() => expect(marker(container, 'unsaved', 'entitlement')).not.toBeNull());
    expect(marker(container, 'unsaved', 'application'), 'no change in the application rules').toBeNull();
    expect(marker(container, 'unsaved', 'entitlement')!.textContent).toBe(T.stepUnsaved);
    const backdating = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.type(backdating, '1');
    await waitFor(() => expect(marker(container, 'unsaved', 'application')).not.toBeNull());
  });

  it('a refused card: nothing is reported saved, the card is outlined and its section heading carries the failed dot', async () => {
    const user = userEvent.setup();
    let fail = true;
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) =>
      fail ? { ok: false, errors: [{ index: 1, error: 'Refused for the test (fictional).' }] } : { ok: true, saved: input.cards.length },
    );
    const { container } = mount('policy', { saveTab });
    await user.selectOptions(cardWith(container, 'allowUpl').querySelector('select[name="allowUnpaidLeaveValue"]') as HTMLSelectElement, 'yes');
    const backdating = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating);
    await user.type(backdating, '9');
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const refused = cardWith(container, 'backdating');
    await waitFor(() => expect(within(refused).getByRole('alert').textContent).toBe('Refused for the test (fictional).'));
    expect(refused.getAttribute('data-card-problem')).toBe('true');
    expect(refused.closest('details')?.open, 'its folded section opened').toBe(true);
    expect(within(cardWith(container, 'allowUpl')).queryByRole('alert')).toBeNull();
    expect(within(bar()).getByRole('alert').textContent).toBe(BAR.failed);
    await waitFor(() => expect(marker(container, 'failed', 'application')).not.toBeNull());
    expect(marker(container, 'failed', 'application')!.textContent).toBe(T.stepFailed);
    expect(marker(container, 'failed', 'entitlement'), 'the accepted card’s section is not marked failed').toBeNull();
    expect(barSave().disabled, 'nothing was saved, so the changes are still there').toBe(false);
    expect(replace).not.toHaveBeenCalled();
    fail = false;
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(2));
    expect(saveTab.mock.calls[1][0].cards, 'both changes are sent again').toHaveLength(2);
    await waitFor(() => expect(marker(container, 'failed', 'application')).toBeNull());
  });

  it('a card whose own check refuses sends nothing at all', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { container } = mount('policy', { saveTab });
    await user.selectOptions(cardWith(container, 'allowUpl').querySelector('select[name="allowUnpaidLeaveValue"]') as HTMLSelectElement, 'yes');
    const backdating = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating);
    await user.type(backdating, '-4');
    await pressSave(user);
    await waitFor(() => expect(within(cardWith(container, 'backdating')).getByRole('alert').textContent).toBe(BAR.cardInvalid));
    expect(saveTab).not.toHaveBeenCalled();
    await waitFor(() => expect(marker(container, 'failed', 'application')).not.toBeNull());
  });

  it('Discard asks "Discard your changes on this tab?" and redraws every section from what is stored', async () => {
    const user = userEvent.setup();
    const { container } = mount('policy');
    await user.selectOptions(cardWith(container, 'allowUpl').querySelector('select[name="allowUnpaidLeaveValue"]') as HTMLSelectElement, 'yes');
    const backdating = () => cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating());
    await user.type(backdating(), '9');
    await waitFor(() => expect(barDiscard().disabled).toBe(false));
    await user.click(barDiscard());
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(BAR.discardConfirmTitle)).toBeTruthy();
    expect(BAR.discardConfirmTitle).toBe('Discard your changes on this tab?');
    expect(within(dialog).getByText(BAR.discardConfirmDescription)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: en.admin.leave.discardChanges }));
    expect(backdating().value).toBe('3');
    expect((cardWith(container, 'allowUpl').querySelector('select[name="allowUnpaidLeaveValue"]') as HTMLSelectElement).value).toBe('no');
    expect(barSave().disabled).toBe(true);
    await waitFor(() => expect(marker(container, 'unsaved', 'entitlement')).toBeNull());
    expect(marker(container, 'unsaved', 'application')).toBeNull();
  });

  it('Leave Type: Name still asks "Save changes?", and the eligibility and approver sections save in the same call', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { container } = mount('type', { saveTab });
    const nameInput = cardWith(container, 'identity').querySelector('input[name="name"]') as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, 'Fictional Exam Leave');
    await user.click(cardWith(container, 'partialApproval').querySelector('input[name="perDateApproval"]') as HTMLInputElement);
    // Each section draws its own marker after its own change, so each is waited for.
    await waitFor(() => expect(marker(container, 'unsaved', 'identity')).not.toBeNull());
    await waitFor(() => expect(marker(container, 'unsaved', 'approvers')).not.toBeNull());
    await pressSave(user);
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(en.admin.leave.saveConfirmTitle)).toBeTruthy();
    expect(saveTab).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: en.admin.leave.saveConfirmConfirm }));
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const input = saveTab.mock.calls[0][0];
    expect(input.tab).toBe('identity');
    expect(input.cards.map((c) => fieldsOf(c))).toEqual([
      expect.objectContaining({ identity: '1', name: 'Fictional Exam Leave' }),
      expect.objectContaining({ partialApproval: '1', perDateApproval: 'on' }),
    ]);
  });
});

describe('69d66f90 · links open their section on the page', () => {
  it('a Fix link to a folded place scrolls there and unfolds it, without leaving the page', () => {
    const { container } = mount('policy');
    const limits = container.querySelector('[data-testid="step1-application-limits"]') as HTMLDetailsElement;
    expect(limits.open).toBe(false);
    expect(limits.id).toBe(`section-applicationLimits-${LEAVE_TYPE}`);
    const followed = fireEvent.click(screen.getByRole('link', { name: 'Fix limits (fictional)' }));
    expect(followed, 'the page does not navigate').toBe(false);
    expect(limits.open).toBe(true);
    expect(scrolled.at(-1)).toBe(limits);
  });

  it('a link to another tab (tables) keeps its address', () => {
    mount('policy');
    const followed = fireEvent.click(screen.getByRole('link', { name: 'Fix tables (fictional)' }));
    expect(followed, 'left to the browser').toBe(true);
  });

  it('a modified click (new tab) is left to the browser', () => {
    mount('policy');
    expect(fireEvent.click(screen.getByRole('link', { name: 'Fix limits (fictional)' }), { ctrlKey: true })).toBe(true);
  });

  it.each([
    ['entitlement', 'section-entitlement'],
    ['application', 'section-application'],
    ['cycle', 'section-cycle'],
    ['earning', 'section-earning'],
    ['balance', 'section-balance'],
  ] as const)('?openStep=%s scrolls to its place on Leave Policy', (openTab, anchor) => {
    mount('policy', { openTab });
    expect(scrolled.at(-1)?.id).toBe(`${anchor}-${LEAVE_TYPE}`);
  });

  it('?openStep=applicationLimits unfolds its section', () => {
    const { container } = mount('policy', { openTab: 'applicationLimits' });
    expect((container.querySelector('[data-testid="step1-application-limits"]') as HTMLDetailsElement).open).toBe(true);
  });

  it.each(['identity', 'eligibility', 'approvers'] as const)('?openStep=%s scrolls to its section on Leave Type', (openTab) => {
    mount('type', { openTab });
    expect(scrolled.at(-1)?.id).toBe(`section-${openTab}-${LEAVE_TYPE}`);
  });

  it('an old remembered step in storage is ignored without error', () => {
    window.localStorage.setItem(`leaveTypeCards:${LEAVE_TYPE}`, JSON.stringify({ activeTab: 'application', policyTab: 'review', activeStep: 'general' }));
    const { container, errors } = mount('policy');
    expect([...container.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section'))).toEqual([
      'entitlement',
      'application',
    ]);
    expect(errors).toEqual([]);
    // Nothing is written back either.
    expect(JSON.parse(window.localStorage.getItem(`leaveTypeCards:${LEAVE_TYPE}`)!)).toEqual({ activeTab: 'application', policyTab: 'review', activeStep: 'general' });
  });
});

describe('69d66f90 · copy', () => {
  it.each(LOCALES)('%s — the section dots, the Discard question and the Leave Policy hint are translated and name no Step 1', (loc) => {
    const m = CATALOGUES[loc].admin.leaveConfigTypes as unknown as {
      stepUnsaved: string;
      stepFailed: string;
      saveBar: Record<string, string>;
      policyTabHint: { entitlement: string };
      step1Rules: { movedEdit: string };
    };
    for (const v of [m.stepUnsaved, m.stepFailed, m.saveBar.discardConfirmTitle, m.saveBar.discardConfirmDescription, m.policyTabHint.entitlement]) {
      expect(v?.trim(), loc).toBeTruthy();
    }
    expect(m.policyTabHint.entitlement).not.toContain(m.step1Rules.movedEdit);
  });
});
