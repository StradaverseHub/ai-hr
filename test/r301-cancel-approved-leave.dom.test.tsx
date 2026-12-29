/**
 * r301 (board 83511d3b) · CANCEL APPROVED LEAVE — THE CARD AND THE PENDING CANCELLATION, RENDERED.
 *
 * Both are CLIENT state: the "How it is applied for" tab only renders after an administrator selects it, and the
 * Pending Cancellation progress only inside the record's slide-out panel. A server render and a curl of the page
 * see neither, so a MISSING_MESSAGE or FORMATTING_ERROR in them would pass tsc, the suite, `next build` and a
 * dev-server log. This file mounts the real components under the SHIPPING catalogues, in all six locales, with
 * next-intl's onError turned into a thrown failure — and clicks.
 *
 *   · the card, switched OFF: one checkbox and the "HR can still cancel" note; no notice / approval / notify;
 *   · ticking it reveals the three settings the mockup shows; switched ON it renders the stored values;
 *   · Emergency Leave has no card; Replacement Leave is never offered "Approved automatically";
 *   · a record with a cancellation waiting reads "Pending Cancellation" on its card, and its panel shows the
 *     levels — requested, level 1 approved, level 2 waiting, cancelled — without repeating the pill.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
// 3ac01b97 — the tab's save bar redraws the page below the frame after a save (lib/action-navigation.ts).
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viCatalogue from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import { LeaveHistoryCards, type LeaveHistoryEntry } from '../components/leave/leave-history-cards';

const CATALOGUES = { en, ms, ta, th, vi: viCatalogue, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const adminLeave = (loc: Locale) =>
  (CATALOGUES[loc] as unknown as { admin: { leave: Record<string, string> } }).admin.leave;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const noop = () => {};

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: 'lt-annual',
    name: 'Annual Leave',
    code: 'ANNUAL',
    description: null,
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
    role: 'annual',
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

function mountTabs(loc: Locale, data: LeaveTypeTabsData) {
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
        openTab="application"
        updateTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={async () => ({ ok: true as const, saved: 0 })}
      />
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

/** The Cancel Approved Leave card: the folded section whose heading is the card title (4a310717). */
const cardFor = (loc: Locale) => {
  const card = screen.getByTestId('step1-cancellation');
  expect(card.querySelector('summary')!.textContent).toContain(adminLeave(loc).cancelApprovedSectionTitle);
  return card;
};
/** What the card would send: a disabled fieldset sends none of its fields. */
const sent = (card: HTMLElement) => [...new FormData(card.querySelector('form')!).keys()];

describe('THE CARD on "How it is applied for", in every locale', () => {
  it.each(LOCALES)('%s — off, then ticked: the three settings are there; no message is missing', async (loc) => {
    const { errors, view } = mountTabs(loc, typeData());
    const card = cardFor(loc);
    const L = adminLeave(loc);
    const allow = within(card).getByRole('checkbox', { name: L.cancelApprovedAllowLabel });
    expect((allow as HTMLInputElement).checked).toBe(false);
    // acf8325b — off, the three settings are not shown, cannot be used, and none of them is sent.
    const settings = card.querySelector('fieldset') as HTMLFieldSetElement;
    expect([settings.hidden, settings.disabled]).toEqual([true, true]);
    for (const field of ['cancelNoticeDays', 'cancelApproval', 'cancelNotify']) expect(settings.querySelector(`[name="${field}"]`), field).not.toBeNull();
    expect(sent(card)).toEqual(['id', 'name', 'cancelApproved']);
    // Its own form, with the marker, the id and the name it must never lose.
    const form = card.querySelector('form')!;
    expect(form.querySelector('input[name="cancelApproved"][value="1"]')).not.toBeNull();
    expect((form.querySelector('input[name="id"]') as HTMLInputElement).value).toBe('lt-annual');
    expect((form.querySelector('input[name="name"]') as HTMLInputElement).value).toBe('Annual Leave');

    await userEvent.click(allow);
    expect([settings.hidden, settings.disabled]).toEqual([false, false]);
    expect(sent(card)).toEqual(['id', 'name', 'cancelApproved', 'employeeCancelApproved', 'cancelNoticeDays', 'cancelApproval']);
    const select = card.querySelector('select[name="cancelApproval"]') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([L.cancelApprovedApprovalReapprove, L.cancelApprovedApprovalAuto]);
    expect(within(card).getByRole('checkbox', { name: L.cancelApprovedNotifyLabel })).toBeTruthy();
    // "Allow cancellation up to [ ] day(s) before each leave day" — one label around the number box.
    const noticeLabel = card.querySelector('input[name="cancelNoticeDays"]')!.closest('label')!;
    expect(noticeLabel.textContent).toContain(L.cancelApprovedNoticeBefore);
    expect(noticeLabel.textContent).toContain(L.cancelApprovedNoticeAfter);
    // What the card is for, and what happens while it is off, is behind the first "i", beside the switch.
    await userEvent.click(within(card).getAllByRole('button')[0]);
    expect(await screen.findByText(L.cancelApprovedOffNote)).toBeTruthy();
    // No MISSING_MESSAGE / FORMATTING_ERROR anywhere on the tab.
    expect(errors, errors.join('\n')).toEqual([]);
    view.unmount();
  });

  it('switched on, it renders what is stored', () => {
    mountTabs('en', typeData({ employeeCancelApproved: true, cancelNoticeDays: 3, cancelAutoApprove: true, cancelNotify: true }));
    const card = cardFor('en');
    expect((card.querySelector('input[name="employeeCancelApproved"]') as HTMLInputElement).checked).toBe(true);
    expect((card.querySelector('input[name="cancelNoticeDays"]') as HTMLInputElement).value).toBe('3');
    expect((card.querySelector('select[name="cancelApproval"]') as HTMLSelectElement).value).toBe('auto');
    expect((card.querySelector('input[name="cancelNotify"]') as HTMLInputElement).checked).toBe(true);
  });

  it('Emergency Leave has no card; Replacement Leave is never offered automatic approval', () => {
    const { view } = mountTabs('en', typeData({ id: 'lt-el', name: 'Emergency Leave', code: 'EL', role: 'emergency' }));
    expect(screen.queryByText(en.admin.leave.cancelApprovedSectionTitle)).toBeNull();
    // …while the rest of the tab is still there.
    expect(screen.getByText(en.admin.leave.applyNoticeSectionTitle)).toBeTruthy();
    view.unmount();

    mountTabs('en', typeData({ id: 'lt-rl', name: 'Replacement Leave', code: 'RL', role: 'replacement', employeeCancelApproved: true, cancelAutoApprove: true }));
    const card = cardFor('en');
    const select = card.querySelector('select[name="cancelApproval"]') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['reapproval']);
    expect(select.value).toBe('reapproval');
    expect(within(card).getByText(en.admin.leave.cancelApprovedReplacementNote)).toBeTruthy();
  });
});

describe('PENDING CANCELLATION on the employee’s own record, in every locale', () => {
  it.each(LOCALES)('%s — the card says Pending Cancellation; the panel shows the levels, not the pill', async (loc) => {
    const leave = (CATALOGUES[loc] as unknown as { leave: Record<string, unknown> }).leave as {
      pendingCancellationStatus: string;
      cancelPendingBadge: string;
      viewDetails: string;
    };
    const entry: LeaveHistoryEntry = {
      id: 'lr-1',
      leaveType: 'Annual Leave',
      groupLabel: null,
      startDate: '2026-10-12',
      endDate: '2026-10-14',
      days: 3,
      // r302 (6c9802c9) — the entry's shape changed with My Leave History's rows: the stage line and the
      // single-manager name/photo fields were replaced by approverLine / approvalProgress (names from
      // migration 0472), plus the date submitted, the reason, a rejection reason and cancellation detail.
      appliedOn: '2026-09-01',
      reason: null,
      approverLine: null,
      approvalProgress: null,
      rejectionReason: null,
      cancellation: null,
      splitRows: null,
      applicationId: '7C41E0A9',
      typeVisual: { color: null, icon: null, code: 'ANNUAL' },
      separatedLine: null,
      sessionSuffix: null,
      sessionLabel: 'Full day',
      statusKey: 'pendingCancellation',
      statusLabel: leave.pendingCancellationStatus,
      cancelPendingLabel: leave.cancelPendingBadge,
      cancelProgress: {
        steps: [
          { label: 'Cancellation requested · 2026-09-17', state: 'done' },
          { label: 'Level 1 · approved', state: 'done' },
          { label: 'Level 2 · waiting for approval', state: 'current' },
          { label: 'Cancelled · days returned to your balance', state: 'upcoming' },
        ],
        dates: 'Days to cancel: 2026-10-13',
        note: 'The same approval levels, in the same order, as the original leave request.',
      },
      documentHref: null,
      documentLabel: null,
      actions: null,
      dateOutcome: null,
    };
    const errors: string[] = [];
    render(
      <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={(e) => errors.push(String((e as Error).message ?? e))}>
        <LeaveHistoryCards entries={[entry]} locale={loc} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(leave.pendingCancellationStatus)).toBeTruthy();
    await userEvent.click(within(screen.getByTestId('leave-history-row')).getByRole('button'));
    const panel = screen.getByRole('dialog');
    for (const s of entry.cancelProgress!.steps) expect(within(panel).getByText(s.label)).toBeTruthy();
    expect(within(panel).getByText('Days to cancel: 2026-10-13')).toBeTruthy();
    // The status badge already says it; the old pill does not repeat it. (In ta, th and vi the two strings are
    // the same words, so this counts the text rather than looking for the pill's absence.)
    const pendingTexts = new Set([leave.pendingCancellationStatus, leave.cancelPendingBadge]);
    const shown = [...pendingTexts].flatMap((txt) => within(panel).queryAllByText(txt));
    expect(shown.length).toBe(1);
    expect(errors, errors.join('\n')).toEqual([]);
  });
});
