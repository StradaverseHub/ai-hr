/**
 * 2e1666ba PART 3 — EVENT / LIFETIME QUOTA, RENDERED. The settings HR edits on the Leave Cycle sub-step, and the event
 * date the employee enters on the Apply form, under the shipping catalogues (English and Malay), with next-intl's
 * onError collected so a missing key or a broken placeholder fails here.
 *
 *   - The fifth Leave Cycle value posts 'event' and asks for its three numbers; any other value hides them.
 *   - Annual, Maternity and Paternity show the value disabled (the service and the DB CHECK refuse it too).
 *   - 2e1666ba rev 4: the Leave Cycle is the shared DescribedSelect (a listbox with each option's description), so the
 *     option is read from the open list and picked by clicking its row; the disabled row carries no reason.
 *   - The Apply form asks an event-cycle type for its event date, states the quota, sends the date to the summary
 *     action, and shows what the event and the employee's service have used. No other type changes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
// 3ac01b97 — the tab's save bar redraws the page below the frame after a save (lib/action-navigation.ts).
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import { LeaveDurationFields, type LeaveApplySummary, type LeaveTypeOption } from '../components/leave-duration-fields';

const CATALOGUES = { en, ms } as const;
type Locale = keyof typeof CATALOGUES;
const sub = (loc: Locale) =>
  (CATALOGUES[loc] as unknown as { admin: { leave: { subStep: Record<string, string> } } }).admin.leave.subStep;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const noop = () => {};

function typeData(over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData {
  return {
    id: 'lt-marriage',
    name: 'Marriage Leave',
    code: 'MARRIAGE',
    description: null,
    paid: true,
    archived: false,
    inUse: false,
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
    essViewConfig: null,
    formulaExplanations: null,
    dayTypeInclusion: null,
    color: null,
    icon: null,
    leaveUnit: 'day',
    yearCycleOverride: null,
    probationEligibility: null,
    visibleToEmployee: null,
    employeeCanApply: null,
    essPlacement: null,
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

function mountTabs(loc: Locale, data: LeaveTypeTabsData) {
  const errors: string[] = [];
  render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={(e) => errors.push(String(e.message ?? e))}>
      <LeaveTypeTabs
        type={data}
        sweep={{ leaveTypeName: data.name, annualSwitch: 'off', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={{}}
        balanceSourceOptions={[]}
        formulaTemplate={null}
        /* 9fc1a7ab — the Leave Cycle moved from tab 1 to the policy step "What they are entitled to" (Leave Policy tab). */
        view="policy"
        openTab="entitlement"
        updateTypeAction={noop}
        archiveTypeAction={noop}
        deleteTypeAction={noop}
        setTypeRulesAction={noop}
        saveTabAction={async () => ({ ok: true as const, saved: 0 })}
      />
    </NextIntlClientProvider>,
  );
  return { errors };
}

type User = ReturnType<typeof userEvent.setup>;
const cycleField = (loc: Locale) => screen.getByRole('combobox', { name: sub(loc).yearTypeLabel });
const cycleForm = (loc: Locale) => cycleField(loc).closest('form') as HTMLFormElement;
/** The Event / Lifetime Quota row of the open list (opened here; the caller closes it or picks from it). */
const eventOption = async (user: User, loc: Locale) => {
  await user.click(cycleField(loc));
  return screen.getByRole('listbox').querySelector('[data-value="event"]') as HTMLElement;
};
const isDisabled = (row: HTMLElement) => row.getAttribute('aria-disabled') === 'true';
const choose = async (user: User, loc: Locale, value: string) => {
  await user.click(cycleField(loc));
  await user.click(screen.getByRole('listbox').querySelector(`[data-value="${value}"]`) as HTMLElement);
};
const posted = (form: HTMLFormElement) => [...new FormData(form).entries()].map(([k, v]) => `${k}=${String(v)}`);

describe('Part 3 · Leave Cycle settings — Event / Lifetime Quota', () => {
  it('English: choosing it on Marriage Leave asks for the three numbers and posts them with the value event', async () => {
    const user = userEvent.setup();
    const { errors } = mountTabs('en', typeData());
    expect(isDisabled(await eventOption(user, 'en'))).toBe(false);
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('event-quota-fields')).toBeNull();

    await choose(user, 'en', 'event');
    const fields = screen.getByTestId('event-quota-fields');
    const perEvent = screen.getByRole('spinbutton', { name: 'Days per event' }) as HTMLInputElement;
    const maxEvents = screen.getByRole('spinbutton', { name: 'Maximum events' }) as HTMLInputElement;
    const maxDays = screen.getByRole('spinbutton', { name: 'Maximum days over service' }) as HTMLInputElement;
    expect(fields).toContainElement(perEvent);
    expect(perEvent.required).toBe(true);
    expect(maxEvents.required).toBe(false);
    expect(maxEvents.placeholder).toBe('No limit');
    expect(maxDays.placeholder).toBe('No limit');
    expect(fields.textContent).toContain(sub('en').eventQuotaHelp);

    await user.type(perEvent, '3');
    await user.type(maxEvents, '1');
    expect(posted(cycleForm('en'))).toEqual(
      expect.arrayContaining(['yearCycle=1', 'yearCycleValue=event', 'eventDaysPerEvent=3', 'eventMaxEvents=1', 'eventMaxTotalDays=']),
    );

    // Any other cycle hides the numbers, so they are not posted (the service clears them).
    await choose(user, 'en', 'c2c');
    expect(screen.queryByTestId('event-quota-fields')).toBeNull();
    expect(posted(cycleForm('en')).some((entry) => entry.startsWith('eventDaysPerEvent='))).toBe(false);
    expect(posted(cycleForm('en'))).toContain('yearCycleValue=c2c');
    expect(errors).toEqual([]);
  });

  it('a stored event quota re-renders selected with its numbers', () => {
    mountTabs('en', typeData({ yearCycleOverride: 'event', eventDaysPerEvent: 2.5, eventMaxEvents: null, eventMaxTotalDays: 10 }));
    expect(cycleField('en')).toHaveTextContent('Event / Lifetime Quota');
    expect(posted(cycleForm('en'))).toContain('yearCycleValue=event');
    expect((screen.getByRole('spinbutton', { name: 'Days per event' }) as HTMLInputElement).value).toBe('2.5');
    expect((screen.getByRole('spinbutton', { name: 'Maximum events' }) as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('spinbutton', { name: 'Maximum days over service' }) as HTMLInputElement).value).toBe('10');
  });

  // The refusal itself is the server's (core/leave.ts eventCycleRefusedFor, passed by page.tsx); its role/code cases
  // are pinned in test/2e1666ba-event-cycle-refusal.test.ts. The screen only draws the answer.
  it('refused by the server: the value is shown disabled, not hidden, and with no reason (rev 4)', async () => {
    const user = userEvent.setup();
    mountTabs('en', typeData({ role: 'maternity', code: 'ML', name: 'Statutory', eventCycleRefused: true }));
    const row = await eventOption(user, 'en');
    expect(row.querySelector('[data-option-label]')?.textContent).toBe('Event / Lifetime Quota');
    expect(isDisabled(row)).toBe(true);
    // Its description is the option's own, without the "Not available for …" sentence.
    expect(row.querySelector('[data-option-description]')?.textContent).toBe(sub('en').yearTypeEventOptionHelp);
    expect(row.textContent).not.toContain('Not available');
    // A greyed-out row cannot be picked.
    await user.click(row);
    expect(posted(cycleForm('en'))).toContain('yearCycleValue=');
    expect(screen.queryByTestId('event-quota-fields')).toBeNull();
  });

  it('not refused (or not told): the value is selectable', async () => {
    const user = userEvent.setup();
    mountTabs('en', typeData({ role: 'marriage', code: 'MARRIAGE', name: 'Marriage', eventCycleRefused: false }));
    expect(isDisabled(await eventOption(user, 'en'))).toBe(false);
    cleanup();
    mountTabs('en', typeData({ code: 'COMPASSIONATE', name: 'Compassionate' }));
    expect(isDisabled(await eventOption(user, 'en'))).toBe(false);
  });

  it('Malay: the option, the three fields and the help, none missing', async () => {
    const user = userEvent.setup();
    const { errors } = mountTabs('ms', typeData({ code: 'COMPASSIONATE', name: 'Cuti Ihsan' }));
    const S = sub('ms');
    expect((await eventOption(user, 'ms')).querySelector('[data-option-label]')?.textContent).toBe('Kuota Peristiwa / Sepanjang Perkhidmatan');
    await user.keyboard('{Escape}');
    await choose(user, 'ms', 'event');
    for (const label of [S.eventDaysPerEvent, S.eventMaxEvents, S.eventMaxTotalDays]) {
      expect(screen.getByRole('spinbutton', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByTestId('event-quota-fields').textContent).not.toMatch(/MISSING_MESSAGE|admin\.leave|\[\[/);
    expect(errors).toEqual([]);
  });
});

const MARRIAGE: LeaveTypeOption = {
  id: '22222222-2222-4222-8222-222222222222',
  label: 'Marriage Leave',
  durations: null,
  eventQuota: { daysPerEvent: 3, maxEvents: 1, maxTotalDays: null },
};
const MEDICAL: LeaveTypeOption = { id: '33333333-3333-4333-8333-333333333333', label: 'Sick', durations: null, eventQuota: null };

function summaryWith(eventQuota: LeaveApplySummary['eventQuota']): LeaveApplySummary {
  return { pending: 0, taken: 0, balance: 0, available: eventQuota?.available ?? 0, eventQuota };
}

function mountApply(loc: Locale, types: LeaveTypeOption[], summaryAction: (p: { employmentId: string; leaveTypeId: string; eventDate?: string }) => Promise<LeaveApplySummary | null>) {
  const errors: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} onError={(e) => errors.push(String(e.message ?? e))}>
      <form>
        <LeaveDurationFields types={types} ownEmploymentId="emp-1" summaryAction={summaryAction} />
      </form>
    </NextIntlClientProvider>,
  );
  return { view, errors };
}

describe('Part 3 · Apply form — the event date and the quota', () => {
  it('English: an event-cycle type states its quota, requires the event date and sends it to the summary', async () => {
    const user = userEvent.setup();
    const summaryAction = vi.fn(async (p: { eventDate?: string }) =>
      summaryWith({
        daysPerEvent: 3,
        maxEvents: 1,
        maxTotalDays: null,
        usedThisEvent: p.eventDate ? 1 : 0,
        eventsUsed: p.eventDate ? 1 : 0,
        daysUsed: p.eventDate ? 1 : 0,
        available: p.eventDate ? 2 : 3,
      }),
    );
    const { view, errors } = mountApply('en', [MARRIAGE, MEDICAL], summaryAction);
    const block = screen.getByTestId('event-quota-apply');
    expect(block.textContent).toContain('Given per event: up to 3 day(s) for each event. At most 1 event(s) over your service.');
    expect(block.textContent).not.toContain('over your service. At most');
    const date = view.container.querySelector('input[name="eventDate"]') as HTMLInputElement;
    expect(date.type).toBe('date');
    expect(date.required).toBe(true);
    expect(block.textContent).toContain('Event date');

    await waitFor(() => expect(summaryAction).toHaveBeenCalled());
    expect(summaryAction.mock.calls[0][0]).not.toHaveProperty('eventDate');

    await user.type(date, '2026-05-01');
    await waitFor(() => expect(summaryAction).toHaveBeenCalledWith({ employmentId: 'emp-1', leaveTypeId: MARRIAGE.id, eventDate: '2026-05-01' }));
    await waitFor(() =>
      expect(screen.getByTestId('event-quota-used').textContent).toBe(
        'This event: 1 day(s) used, 2 day(s) left. Over your service: 1 day(s) across 1 event(s).',
      ),
    );
    expect(new FormData(view.container.querySelector('form')!).get('eventDate')).toBe('2026-05-01');
    expect(errors).toEqual([]);
  });

  it('any other leave type shows no event field and sends no event date', async () => {
    const summaryAction = vi.fn(async () => summaryWith(null));
    const { view } = mountApply('en', [MEDICAL, MARRIAGE], summaryAction);
    expect(screen.queryByTestId('event-quota-apply')).toBeNull();
    expect(view.container.querySelector('input[name="eventDate"]')).toBeNull();
    await waitFor(() => expect(summaryAction).toHaveBeenCalled());
    for (const [args] of summaryAction.mock.calls as unknown as [Record<string, unknown>][]) expect(args).not.toHaveProperty('eventDate');
  });

  it('Malay: the notice and the event-date label, none missing', () => {
    const { errors } = mountApply('ms', [{ ...MARRIAGE, eventQuota: { daysPerEvent: 2, maxEvents: null, maxTotalDays: 6 } }], vi.fn(async () => null));
    const block = screen.getByTestId('event-quota-apply');
    expect(block.textContent).toContain('Diberi bagi setiap peristiwa: sehingga 2 hari bagi setiap peristiwa. Paling banyak 6 hari sepanjang perkhidmatan anda.');
    expect(block.textContent).toContain('Tarikh peristiwa');
    expect(block.textContent).not.toMatch(/MISSING_MESSAGE|leave\.eventQuota|\[\[/);
    expect(errors).toEqual([]);
  });
});
