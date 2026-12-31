/**
 * Board 69d66f90 Stage 1 (owner-approved plan, revision 2) — Leave Type and Leave Policy are each ONE page — RENDERED.
 *
 *   · No step buttons on either tab: no "tabs" list, no aria-current="step"; every section is on the page, in the plan's
 *     order (Leave Type: Basic Information, Visual Appearance, Who is eligible, Approval; Leave Policy since boards
 *     4a310717 and 54667f1a: the five boxes Leave Cycle, Earning Method, Entitlement Rounding, Negative Balance and Unpaid
 *     Leave; d5444f97: a sixth, When an employee resigns, on Annual Leave: test/leave-pay-items-d5444f97.dom.test.tsx).
 *   · 565e61c4: the application rules are a tab of their own, Application Rules, with its own Save. Every application field is
 *     drawn once, there; neither tab posts anything of the other. 54667f1a: three of them stand open and four are folded;
 *     Balance Deduction Source, Allowed Durations, Duplicate Applications and Override Leave Application are on neither tab.
 *   · 4a310717: how much leave employees receive is not on Leave Policy. No table, count, default table or carry forward is
 *     drawn there, and none is posted by its Save.
 *   · The Leave Cycle and the rule sections are edited on Leave Policy, once; the read-only copies and "Edit in Step 1"
 *     are gone, and the Leave Type tab draws none of them.
 *   · Changed cards in different sections go in ONE call, in screen order (10581fd1: of every step at once, tested in
 *     test/leave-one-save-10581fd1.dom.test.tsx); a refused
 *     card is outlined, its section heading carries the failed dot, nothing is reported saved; unsaved dots sit on the
 *     section headings; Discard asks "Discard your changes?", names the step, and redraws every section from what is stored.
 *   · Name and Code still ask "Save changes?".
 *   · A link to a place on the page scrolls there without leaving the page; `openTab` (an old or saved `?openStep=`
 *     address) does the same.
 *   · Leave Policy draws 4 card forms and Application Rules 10, within what LEAVE_TYPE_TAB_MAX_CARDS allows one Save.
 * Harness copied from test/0a9934e0-step1-rules.dom.test.tsx. Fictional data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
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

import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { nothingChanges, workflowField } from './helpers/approval-workflow-field';
import { payItems, UNPAID } from './helpers/leave-pay-item-screens';
import type { LeaveWorkspaceSection } from '../lib/leave-configuration-tabs';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const T = en.admin.leaveConfigTypes;
const BAR = T.saveBar;

const noop = () => {};
const LEAVE_TYPE = '0aaaaaaa-0000-4000-8000-00000069d66f';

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

/** Links to places on the page, as any part of it may draw them (`data-leave-section`). */
const placeLinks = (
  <>
    <a href={`/admin/leave-config/types?view=application&leaveType=${LEAVE_TYPE}&openStep=applicationLimits`} data-leave-section="applicationLimits">
      Fix limits (fictional)
    </a>
    <a href={`/admin/leave-config/entitlement-tables?leaveType=${LEAVE_TYPE}`}>Fix tables (fictional)</a>
  </>
);

type SaveSpy = Mock<SaveLeaveTypeTab>;
const saveSpy = (): SaveSpy => vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));

function mount(
  view: 'type' | 'policy' | 'application',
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
        sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        approvalWorkflow={view === 'type' ? workflowField() : null}
        checkWorkflowAction={nothingChanges}
        openTab={opts.openTab}
        view={view}
        payItems={payItems()}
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
/** The mock-ups' order: the boxes of Leave Policy (4a310717, 54667f1a), the three open cards of Application Rules, then its
 *  folds (54667f1a). acf8325b: the document rules stand under the attachment, so Supporting Document is no fold of its own. */
const POLICY_BOXES = ['step1-leave-cycle', 'earning-method-box', 'entitlement-rounding-box', 'policy-negative-balance', 'policy-unpaid-leave'] as const;
const APPLICATION_BOXES = ['step1-application-limits', 'step1-minimum-notice', 'step1-duration-calculation'] as const;
const APPLICATION_FOLDS = ['step1-backdated-leave', 'step1-application-fields', 'step1-cancellation'] as const;
const APPLICATION_SECTIONS = [...APPLICATION_BOXES, ...APPLICATION_FOLDS] as const;
/** The marker of every card on each tab, in screen order: what one Save may write. */
const POLICY_CARDS = ['yearCycle', 'earningRendered', 'negativeBalance', 'allowUnpaidUnder'] as const;
/** d5444f97 — the marker of Unpaid Leave says which Entitlement Type its box was drawn for; every other marker is 1. */
const MARKED = (name: string) => (name === 'allowUnpaidUnder' ? 'balance' : '1');
const APPLICATION_CARDS = [
  'minDays', 'minAdvance', 'counting', 'halfShift', 'dayTypeInclusion',
  'backdating', 'applicationFields', 'document', 'applyNotice', 'cancelApproved',
] as const;
/** acf8325b — every card form in screen order: the reason has one of its own, whose marker is the setting itself (df384f3d). */
const cardOf = (form: HTMLFormElement) =>
  [...POLICY_CARDS, ...APPLICATION_CARDS].find((name) => form.querySelector(`input[type="hidden"][name="${name}"][value="${MARKED(name)}"]`))
  ?? (form.querySelector('input[type="radio"][name="leaveReasonSetting"]') ? 'reason' : undefined);
const allowUnpaid = () => screen.getByRole('checkbox', { name: T.payrollItems.unpaidAllowLabel });
const APPLICATION_FORMS = [...APPLICATION_CARDS.slice(0, 8), 'reason', ...APPLICATION_CARDS.slice(8)];
/** 54667f1a — the two maximums share the form of the minimum, each with its marker. */
const WITH_THE_MINIMUM = ['minDaysDurations', 'maxConsecutive', 'applicationLimits'] as const;
/** 54667f1a — what no page posts any more: a save that still does is refused (test/leave-policy-removed-cards-54667f1a.test.ts). */
const REMOVED = {
  cards: ['balanceSource', 'durations', 'duplicatePolicy', 'overrideRules'],
  fields: ['balanceSourceMode', 'balanceSourceTypeId', 'duration', 'duplicatePolicyValue', 'override_advance_notice_not_met', 'override_insufficient_balance'],
  boxes: ['policy-balance-source', 'step1-allowed-durations', 'step1-duplicate-applications', 'step1-override-rules', 'step1-application-timing'],
} as const;

describe('69d66f90 · no step buttons; every section on the page, in the plan\'s order', () => {
  it.each(LOCALES)('%s — Leave Type: Basic Information, Visual Appearance, Approval; no rule sections, no Who is eligible (ea12f4c1)', (loc) => {
    const { container, errors } = mount('type', { loc });
    expect(container.querySelector('[aria-current="step"]'), 'no step buttons').toBeNull();
    expect(screen.queryByRole('list', { name: CATALOGUES[loc].admin.leaveConfigTypes.tabsLabel })).toBeNull();
    const sections = [...container.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section'));
    expect(sections).toEqual(['identity', 'approvers']);
    expect(container.querySelector('input[name="eligibility"]')).toBeNull();
    inOrder(
      ['step1-basic-info', 'step1-visual'].map((id) => container.querySelector(`[data-testid="${id}"]`)),
      ['basic', 'visual'],
    );
    // e0a606e2 (replaces owner decision D1 here) — the AI line under Name is gone.
    expect(container.querySelector('[data-testid="ai-sensitive-line"]'), 'no AI line').toBeNull();
    // The Leave Cycle and the rule sections are not on this tab any more.
    for (const id of [...POLICY_BOXES, ...APPLICATION_SECTIONS]) expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    for (const name of ['yearCycle', 'minDays', 'maxConsecutive', 'counting', 'dayTypeInclusion', 'backdating', 'minAdvance', 'applicationFields']) {
      expect(container.querySelector(`input[name="${name}"]`), name).toBeNull();
    }
    bar();
    expect(errors).toEqual([]);
  });

  it.each(LOCALES)('%s — Leave Policy: exactly the five boxes, and nothing of the application rules', (loc) => {
    const { container, errors } = mount('policy', { loc });
    expect(container.querySelector('[aria-current="step"]'), 'no step buttons').toBeNull();
    expect(screen.queryByRole('list', { name: CATALOGUES[loc].admin.leaveConfigTypes.tabsLabel })).toBeNull();
    const sections = [...container.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section'));
    expect(sections).toEqual(['entitlement']);
    inOrder(POLICY_BOXES.map((id) => container.querySelector(`[data-testid="${id}"]`)), POLICY_BOXES);
    const boxes = [...container.querySelectorAll('[data-step-section="entitlement"] section')].map((el) => el.getAttribute('data-testid'));
    expect(boxes).toEqual([...POLICY_BOXES]);
    for (const id of APPLICATION_SECTIONS) expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    // 10581fd1: the one Save bar stands above the first box, outside the part that scrolls.
    expect(container.querySelector(`[data-testid="${POLICY_BOXES[0]}"]`)!.compareDocumentPosition(bar()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByTestId('leave-type-scroll-body').contains(bar())).toBe(false);
    // The Leave Type tab's sections are not drawn here.
    expect(container.querySelector('input[name="identity"]')).toBeNull();
    expect(container.querySelector('input[name="eligibility"]')).toBeNull();
    expect(errors).toEqual([]);
  });

  it.each(LOCALES)('%s — Application Rules: the three open cards, then the three folded rules, closed, each saying what is set', (loc) => {
    const { container, errors } = mount('application', { loc });
    const sections = [...container.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section'));
    expect(sections).toEqual(['application']);
    for (const id of POLICY_BOXES) expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    inOrder(APPLICATION_SECTIONS.map((id) => container.querySelector(`[data-testid="${id}"]`)), APPLICATION_SECTIONS);
    for (const id of APPLICATION_BOXES) expect(container.querySelector(`[data-testid="${id}"]`)!.closest('details'), `${id} stands open`).toBeNull();
    const folds = [...container.querySelectorAll<HTMLDetailsElement>('[data-step-section="application"] details')];
    expect(folds.map((el) => el.getAttribute('data-testid'))).toEqual([...APPLICATION_FOLDS]);
    expect(folds.filter((el) => el.open)).toEqual([]);
    // Each fold says what is set beside its name, so nothing has to be opened to read it.
    for (const fold of folds) {
      expect(fold.querySelector(`summary [data-testid="${fold.dataset.testid}-summary"]`)?.textContent?.trim(), fold.dataset.testid).toBeTruthy();
    }
    expect(folds[0]!.compareDocumentPosition(bar()) & Node.DOCUMENT_POSITION_PRECEDING, '10581fd1: the bar stands above the cards').toBeTruthy();
    expect(container.querySelector('input[name="identity"]')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('the cards and rules are named as the approved picture names them', () => {
    const { container } = mount('application');
    expect(APPLICATION_BOXES.map((id) => container.querySelector(`[data-testid="${id}"] h4`)!.textContent)).toEqual([
      'Application Limits', 'Minimum Advance Notice', 'Leave Duration Calculation',
    ]);
    expect(APPLICATION_FOLDS.map((id) => container.querySelector(`[data-testid="${id}"] summary .font-medium`)!.textContent)).toEqual([
      'Backdated leave', 'Application Fields', 'Cancel Approved Leave',
    ]);
  });

  it('Emergency Leave has no notice, backdating or cancellation of its own on Application Rules', () => {
    const { container, errors } = mount('application', { data: typeData({ code: 'EMERGENCY', role: 'emergency' }) });
    for (const name of ['minAdvance', 'backdating', 'cancelApproved']) expect(container.querySelector(`input[name="${name}"]`), name).toBeNull();
    expect(container.querySelector('input[name="minDays"]'), 'it has the minimum, which decides what is offered (54667f1a)').not.toBeNull();
    expect(container.querySelector('[data-testid="step1-emergency-timing"]')!.textContent).toContain(T.step1Rules.timingEmergency);
    expect(container.querySelector('[data-testid="step1-cancellation"]')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('every setting has exactly one form, on one of the two tabs, and no read-only copy or "Edit in Step 1" is left', () => {
    const drawn = { policy: mount('policy').container, application: mount('application').container };
    const count = (view: keyof typeof drawn, name: string) => drawn[view].querySelectorAll(`form[data-tab-card] input[type="hidden"][name="${name}"][value="${MARKED(name)}"]`).length;
    for (const name of POLICY_CARDS) expect([count('policy', name), count('application', name)], name).toEqual([1, 0]);
    for (const name of [...APPLICATION_CARDS, ...WITH_THE_MINIMUM]) expect([count('policy', name), count('application', name)], name).toEqual([0, 1]);
    for (const container of Object.values(drawn)) {
      for (const name of [...REMOVED.cards, ...REMOVED.fields]) expect(container.querySelector(`[name="${name}"]`), name).toBeNull();
      for (const id of REMOVED.boxes) expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
      expect(container.querySelector('[data-testid^="moved-"]')).toBeNull();
      expect(container.textContent).not.toContain(T.step1Rules.movedEdit);
    }
  });

  it.each([['policy', [...POLICY_CARDS], 4], ['application', APPLICATION_FORMS, 11]] as const)(
    'draws the card forms of %s in screen order; the server accepts 22 in one Save (LEAVE_TYPE_TAB_MAX_CARDS)',
    (view, cards, count) => {
      const { container } = mount(view);
      const forms = [...container.querySelectorAll<HTMLFormElement>('form[data-tab-card]')];
      expect(forms.map(cardOf)).toEqual(cards);
      expect(forms).toHaveLength(count);
    },
  );

  it.each(['policy', 'application'] as const)('%s draws and posts nothing about tables, counts, the default table or carry forward (4a310717)', (view) => {
    const { container } = mount(view);
    for (const id of ['policy-tables', 'step1-carry-forward', 'carry-in-tables', 'carry-in-tables-note', 'leave-policy-review', 'default-table-card']) {
      expect(container.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    }
    for (const place of ['tables', 'carry', 'review']) expect(document.getElementById(`section-${place}-${LEAVE_TYPE}`), place).toBeNull();
    const posted = new Set([...container.querySelectorAll('form[data-tab-card]')].flatMap((form) => [...new FormData(form as HTMLFormElement).keys()]));
    expect(posted.size, 'non-vacuous').toBeGreaterThan(10);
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
    await user.click(allowUnpaid());
    // Its pay item is needed with it (d5444f97).
    await user.click(within(screen.getByTestId('pay-item-unpaid')).getByRole('button'));
    await user.type(await screen.findByRole('combobox', { name: T.payrollItems.search }), UNPAID.code);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(bar().textContent).toContain('Not saved yet: Leave Policy'));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const input = saveTab.mock.calls[0][0];
    expect(input.leaveTypeId).toBe(LEAVE_TYPE);
    expect(input.cards.map((c) => c.kind)).toEqual(['negativeBalance', 'unpaidLeave']);
    expect(fieldsOf(input.cards[0])).toMatchObject({ negativeBalance: '1', allowNegativeBalanceValue: 'yes', maxNegativeBalance: '2' });
    expect(fieldsOf(input.cards[1])).toMatchObject({ allowUnpaidUnder: 'balance', allowUnpaid: 'yes', unpaidPayItemId: UNPAID.id });
    await waitFor(() => expect(bar().textContent).toContain(BAR.saved));
  });

  it('565e61c4 — Application Rules saves its own changed cards in ONE call, as the Application Rules tab, and sends no other card', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { container } = mount('application', { saveTab });
    const backdating = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating);
    await user.type(backdating, '7');
    await user.type(cardWith(container, 'minAdvance').querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '5');
    await waitFor(() => expect(bar().textContent).toContain('Not saved yet: Application Rules'));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const input = saveTab.mock.calls[0][0];
    expect(input.leaveTypeId).toBe(LEAVE_TYPE);
    expect(input.cards.map((c) => c.kind)).toEqual(['type', 'type']);
    expect(fieldsOf(input.cards[0])).toMatchObject({ minAdvance: '1', minAdvanceDays: '5', minAdvanceDayType: 'calendar_days' });
    expect(fieldsOf(input.cards[1])).toMatchObject({ backdating: '1', backdatingLimitDays: '7' });
    // Only the marker of the card itself: nothing of Leave Policy, and no unchanged rule.
    for (const card of input.cards) expect([...POLICY_CARDS, ...APPLICATION_CARDS].filter((name) => fieldsOf(card)[name] === MARKED(name))).toHaveLength(1);
    await waitFor(() => expect(bar().textContent).toContain(BAR.saved));
  });

  it('unsaved dots sit on the section headings that hold a change', async () => {
    const user = userEvent.setup();
    const { container } = mount('policy');
    expect(marker(container, 'unsaved', 'entitlement')).toBeNull();
    await user.click(allowUnpaid());
    await waitFor(() => expect(marker(container, 'unsaved', 'entitlement')).not.toBeNull());
    expect(marker(container, 'unsaved', 'entitlement')!.textContent).toBe(T.stepUnsaved);
    cleanup();
    const rules = mount('application').container;
    expect(marker(rules, 'unsaved', 'application')).toBeNull();
    await user.type(cardWith(rules, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement, '1');
    await waitFor(() => expect(marker(rules, 'unsaved', 'application')).not.toBeNull());
  });

  it('a refused card: nothing is reported saved, the card is outlined and its section heading carries the failed dot', async () => {
    const user = userEvent.setup();
    let fail = true;
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) =>
      fail ? { ok: false, errors: [{ index: 1, error: 'Refused for the test (fictional).' }] } : { ok: true, saved: input.cards.length },
    );
    const { container } = mount('application', { saveTab });
    await user.type(cardWith(container, 'minAdvance').querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '2');
    const backdating = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating);
    await user.type(backdating, '9');
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const refused = cardWith(container, 'backdating');
    await waitFor(() => expect(within(refused).getByRole('alert').textContent).toBe('Refused for the test (fictional).'));
    expect(refused.getAttribute('data-card-problem')).toBe('true');
    expect(refused.closest('details')?.open, 'its folded section opened').toBe(true);
    expect(within(cardWith(container, 'minAdvance')).queryByRole('alert'), 'the accepted card is not marked').toBeNull();
    expect(within(bar()).getByRole('alert').textContent).toBe('Nothing was saved. See Application Rules.');
    await waitFor(() => expect(marker(container, 'failed', 'application')).not.toBeNull());
    expect(marker(container, 'failed', 'application')!.textContent).toBe(T.stepFailed);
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
    const { container } = mount('application', { saveTab });
    await user.type(cardWith(container, 'minAdvance').querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '2');
    const backdating = cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating);
    await user.type(backdating, '-4');
    await pressSave(user);
    await waitFor(() => expect(within(cardWith(container, 'backdating')).getByRole('alert').textContent).toBe(BAR.cardInvalid));
    expect(saveTab).not.toHaveBeenCalled();
    await waitFor(() => expect(marker(container, 'failed', 'application')).not.toBeNull());
  });

  it('Discard asks "Discard your changes?", names the step, and redraws every section from what is stored', async () => {
    const user = userEvent.setup();
    const { container } = mount('application');
    const cancel = () => cardWith(container, 'cancelApproved').querySelector('input[name="employeeCancelApproved"]') as HTMLInputElement;
    await user.click(cancel());
    expect(cancel().checked).toBe(true);
    const backdating = () => cardWith(container, 'backdating').querySelector('input[name="backdatingLimitDays"]') as HTMLInputElement;
    await user.clear(backdating());
    await user.type(backdating(), '9');
    await waitFor(() => expect(barDiscard().disabled).toBe(false));
    await user.click(barDiscard());
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(BAR.discardConfirmTitle)).toBeTruthy();
    expect(BAR.discardConfirmTitle).toBe('Discard your changes?');
    expect(within(dialog).getByText('Your changes on Application Rules will be lost and the saved settings shown again.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: en.admin.leave.discardChanges }));
    expect(backdating().value).toBe('3');
    expect(cancel().checked, 'a switch the page itself holds goes back too').toBe(false);
    expect(barSave().disabled).toBe(true);
    await waitFor(() => expect(marker(container, 'unsaved', 'application')).toBeNull());
  });

  it('Leave Type: Name still asks "Save changes?", and the approver section saves in the same call', async () => {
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
    expect(input.cards.map((c) => fieldsOf(c))).toEqual([
      expect.objectContaining({ identity: '1', name: 'Fictional Exam Leave' }),
      expect.objectContaining({ partialApproval: '1', perDateApproval: 'on' }),
    ]);
  });
});

describe('69d66f90 · links open their section on the page', () => {
  // 54667f1a — Application Limits, the one place a link names there, stands open: there is nothing to unfold.
  it('a Fix link to a place on the page scrolls there, without leaving the page', () => {
    const { container } = mount('application');
    const limits = container.querySelector('[data-testid="step1-application-limits"]') as HTMLElement;
    expect(limits.id).toBe(`section-applicationLimits-${LEAVE_TYPE}`);
    const followed = fireEvent.click(screen.getByRole('link', { name: 'Fix limits (fictional)' }));
    expect(followed, 'the page does not navigate').toBe(false);
    expect(scrolled.at(-1)).toBe(limits);
  });

  it('a link to another tab (tables) keeps its address', () => {
    mount('policy');
    const followed = fireEvent.click(screen.getByRole('link', { name: 'Fix tables (fictional)' }));
    expect(followed, 'left to the browser').toBe(true);
  });

  it('a modified click (new tab) is left to the browser', () => {
    mount('application');
    expect(fireEvent.click(screen.getByRole('link', { name: 'Fix limits (fictional)' }), { ctrlKey: true })).toBe(true);
  });

  it.each([
    ['entitlement', 'section-entitlement'],
    ['cycle', 'section-cycle'],
    ['earning', 'section-earning'],
    ['balance', 'section-balance'],
  ] as const)('?openStep=%s scrolls to its place on Leave Policy', (openTab, anchor) => {
    mount('policy', { openTab });
    expect(scrolled.at(-1)?.id).toBe(`${anchor}-${LEAVE_TYPE}`);
  });

  it('a link to a place on the other tab is left to the browser', () => {
    mount('policy');
    expect(fireEvent.click(screen.getByRole('link', { name: 'Fix limits (fictional)' }))).toBe(true);
  });

  it('?openStep=application scrolls to the section on Application Rules', () => {
    mount('application', { openTab: 'application' });
    expect(scrolled.at(-1)?.id).toBe(`section-application-${LEAVE_TYPE}`);
  });

  it('?openStep=applicationLimits scrolls to its card on Application Rules', () => {
    const { container } = mount('application', { openTab: 'applicationLimits' });
    expect(scrolled.at(-1)).toBe(container.querySelector('[data-testid="step1-application-limits"]'));
  });

  it.each(['identity', 'approvers'] as const)('?openStep=%s scrolls to its section on Leave Type', (openTab) => {
    mount('type', { openTab });
    expect(scrolled.at(-1)?.id).toBe(`section-${openTab}-${LEAVE_TYPE}`);
  });

  it('an old remembered step in storage is ignored without error', () => {
    window.localStorage.setItem(`leaveTypeCards:${LEAVE_TYPE}`, JSON.stringify({ activeTab: 'application', policyTab: 'review', activeStep: 'general' }));
    const { container, errors } = mount('policy');
    expect([...container.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section'))).toEqual(['entitlement']);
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
