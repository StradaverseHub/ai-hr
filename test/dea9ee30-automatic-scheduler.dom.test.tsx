/**
 * Board dea9ee30: THE AUTOMATIC ENTITLEMENT SCHEDULER ON LEAVE POLICY (80f9d462; it stood on Basic Information), rendered in the leave
 * type's own page with the shipping catalogues, and saved with the tab's one Save.
 *
 *  §1 a leave type nobody has set: off at 12:00 AM, both groups unticked, and the first run explained;
 *  §2 what is sent, and only when the card was changed;
 *  §3 no employee group: it is saved as off, a line says so, and nothing stops Save (80f9d462);
 *  §4 a schedule that is on: when it ran, when it runs next, or that nobody has heard from it;
 *  §5 leave types it cannot be on, also by a choice on the page that is not saved yet, and what turned it off;
 *  §6 six languages;
 *  §7 Daily Accrual: added at month end, and what to do before Annual Leave gets its whole year on the 1st day (decision D5).
 *
 * Allow proration, in the same box, is test/leave-allow-proration-80f9d462.dom.test.tsx.
 * What the save stores and refuses is test/dea9ee30-schedule-settings-db.test.ts; what moves on the screen, the browser test of the
 * same name as this one. Fictional names only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import type { LeaveTypeScheduleView } from '../core/leave-type-schedule';
import type { ScheduleBlock } from '../lib/leave-schedule';
import { SCHEDULED_TYPE, scheduleOn, scheduleView } from './helpers/automatic-scheduler-screens';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

type Messages = typeof en;
const LOCALES = [['en', en], ['ms', ms], ['ta', ta], ['th', th], ['vi', vi_], ['zh', zh]] as unknown as [string, Messages][];
const S = en.admin.leaveTypeSchedule, BAR = en.admin.leaveConfigTypes.saveBar;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function mount(schedule: LeaveTypeScheduleView | null = scheduleView(), locale = 'en', messages: Messages = en, answer: SaveLeaveTypeTab = async (input) => ({ ok: true, saved: input.cards.length }), own: { annual: boolean; accrualMethod: 'earned_monthly' | 'earned_daily' | null } = { annual: false, accrualMethod: 'earned_monthly' }) {
  const errors: string[] = [];
  const save = vi.fn<SaveLeaveTypeTab>(answer);
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages as never} onError={(e) => errors.push(String(e.message ?? e))}>
      <LeaveTypeTabs
        type={replacementLeaveType({ id: SCHEDULED_TYPE, name: 'Fictional Study Leave', code: 'STUDY_FIC', role: own.annual ? 'annual' : null, yearCycleOverride: 'c2c', rules: { accrualMethod: own.accrualMethod, accrualDay: 1, accrualUnconfigured: own.accrualMethod ? null : '2026-01-01T00:00:00.000Z' } })}
        sweep={{ leaveTypeName: 'Fictional Study Leave', annualLeave: false, earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        view="policy"
        schedule={schedule}
        isAnnualLeave={own.annual}
        updateTypeAction={() => {}}
        setTypeRulesAction={() => {}}
        saveTabAction={save}
      />
    </NextIntlClientProvider>,
  );
  const user = userEvent.setup();
  const card = () => screen.getByTestId('automatic-scheduler');
  const toggle = () => within(card()).getByRole<HTMLInputElement>('switch', { name: messages.admin.leaveTypeSchedule.enable });
  const time = () => within(card()).getByLabelText<HTMLButtonElement>(messages.admin.leaveTypeSchedule.time);
  const box = (name: string) => within(card()).getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${name}`) });
  const bar = () => screen.getByTestId('tab-save-bar');
  const saveButton = () => within(bar()).getByRole<HTMLButtonElement>('button', { name: messages.admin.leave.save });
  const choose = async (label: string) => {
    await user.click(time());
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: label }));
  };
  return { errors, save, user, card, toggle, time, box, bar, saveButton, choose };
}
const sent = (over: Record<string, string>) => [{
  kind: 'schedule',
  entries: Object.entries({ id: SCHEDULED_TYPE, scheduleEnabled: '0', scheduleHour: '0', scheduleExisting: '0', scheduleNewJoiners: '0', ...over }),
}];

describe('§1 a leave type nobody has set', () => {
  it('is off, at 12:00 AM, with both groups unticked and greyed out; nothing waits to be saved', () => {
    const { card, toggle, time, box, saveButton, errors } = mount();
    expect(within(card()).getByRole('heading', { name: 'Automatic Entitlement Scheduler' })).toBeVisible();
    expect(screen.getByTestId('automatic-scheduler-state')).toHaveTextContent('Disabled');
    expect(toggle()).not.toBeChecked();
    expect(time()).toHaveTextContent('12:00 AM');
    expect(time()).toBeDisabled();
    for (const name of [S.existing, S.newJoiners]) {
      expect(box(name)).not.toBeChecked();
      expect(box(name)).toBeDisabled();
    }
    expect(card()).toHaveTextContent('Joined before 01-Jan-2026');
    expect(card()).toHaveTextContent('Joined on or after 01-Jan-2026');
    expect(card()).toHaveTextContent('Adds this leave by itself, following the Earning Method. Leave already given is not added again.');
    expect(card(), 'nobody has to set it').toHaveTextContent('Optional');
    expect(saveButton()).toBeDisabled();
    expect(errors).toEqual([]);
  });

  it('says what the first run does, with the way to look first; nothing pretends it has run', () => {
    const { card } = mount();
    const note = screen.getByTestId('automatic-scheduler-first-run');
    expect(note).toHaveTextContent('The first run adds everything this leave type still owes for this year.');
    expect(within(note).getByRole('link', { name: 'Generate Entitlement' })).toHaveAttribute('href', '/admin/leave-config/generate');
    expect(screen.queryByTestId('automatic-scheduler-status')).toBeNull();
    expect(within(card()).queryByText(S.next)).toBeNull();
  });

  it('never saved, while the monthly run still adds this leave: the note says so, and only then', () => {
    const words = 'Until this section is saved for the first time, this leave type stays with the monthly run, as today.';
    const first = 'open Generate Entitlement and go to Employee Selection.';
    mount(scheduleView({ monthlyRun: true }));
    expect(screen.getByTestId('automatic-scheduler-state')).toHaveTextContent('Disabled');
    expect(screen.getByTestId('automatic-scheduler-first-run')).toHaveTextContent(`${first} ${words}`);
    cleanup();
    mount();
    expect(screen.getByTestId('automatic-scheduler-first-run').textContent).toMatch(/go to Employee Selection\.$/);
    expect(screen.queryByText(words, { exact: false })).toBeNull();
  });

  it('stands on Leave Policy, under Leave Cycle and Earning Method, and nowhere for a type whose page has no such section', () => {
    mount();
    const card = screen.getByTestId('automatic-scheduler');
    expect(card.closest('[data-step-section]')).toHaveAttribute('data-step-section', 'entitlement');
    for (const above of ['step1-leave-cycle', 'policy-earning']) expect(screen.getByTestId(above).compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING, above).toBeTruthy();
    cleanup();
    mount(null);
    expect(screen.queryByTestId('automatic-scheduler')).toBeNull();
  });
});

describe('§2 what is sent', () => {
  it('offers every hour from 12:00 AM to 11:00 PM, in order', async () => {
    const { user, time, toggle } = mount();
    await user.click(toggle());
    await user.click(time());
    const hours = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    expect(hours).toHaveLength(24);
    expect([hours[0], hours[1], hours[11], hours[12], hours[13], hours[23]]).toEqual(['12:00 AM', '1:00 AM', '11:00 AM', '12:00 PM', '1:00 PM', '11:00 PM']);
  });

  it('turned on for one group at an hour: one card, with exactly that', async () => {
    const { user, save, toggle, choose, box, saveButton, bar } = mount();
    await user.click(toggle());
    await choose('6:00 AM');
    await user.click(box(S.existing));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(within(bar()).getByRole('status')).toHaveTextContent(BAR.saved));
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![0]).toEqual({ leaveTypeId: SCHEDULED_TYPE, tab: 'policy', cards: sent({ scheduleEnabled: '1', scheduleHour: '6', scheduleExisting: '1' }) });
  });

  it('turned off: the hour and the groups stay as they are for the next time', async () => {
    const { user, save, toggle, saveButton, box } = mount(scheduleOn({ hour: 6, newJoiners: false }));
    await user.click(toggle());
    expect(box(S.existing)).toBeChecked();
    expect(box(S.existing)).toBeDisabled();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].cards).toEqual(sent({ scheduleHour: '6', scheduleExisting: '1' }));
  });

  it('put back as it was: there is nothing to save', async () => {
    const { user, toggle, saveButton } = mount(scheduleOn());
    await user.click(toggle());
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(toggle());
    await waitFor(() => expect(saveButton()).toBeDisabled());
  });

  it('what the server refuses is said on this card', async () => {
    const words = 'Fictional refusal of the server.';
    const { user, toggle, box, saveButton, card } = mount(scheduleView(), 'en', en, async () => ({ ok: false, errors: [{ index: 0, error: words }] }));
    await user.click(toggle());
    await user.click(box(S.newJoiners));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(within(card()).getByText(words)).toBeVisible());
    expect(box(S.newJoiners), 'and what HR chose is still there').toBeChecked();
  });
});

describe('§3 no employee group', () => {
  it('turned on without one: a line says that it stays off, nothing is an error, and there is nothing to save', async () => {
    const { user, toggle, box, saveButton, card } = mount();
    await user.click(toggle());
    expect(within(card()).getByRole('status')).toHaveTextContent('No employee group is chosen, so the scheduler will be saved as off.');
    expect(within(card()).queryByRole('alert')).toBeNull();
    expect(saveButton(), 'off is what is stored').toBeDisabled();
    await user.click(box(S.newJoiners));
    expect(within(card()).queryByRole('status')).toBeNull();
    await waitFor(() => expect(saveButton()).toBeEnabled());
  });

  it('the last tick of a schedule that is on goes: it is said at once, and Save turns the schedule off', async () => {
    const { user, save, box, saveButton, card } = mount(scheduleOn({ hour: 6, newJoiners: false }));
    await user.click(box(S.existing));
    expect(within(card()).getByRole('status')).toHaveTextContent(S.noGroup);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].cards).toEqual(sent({ scheduleHour: '6' }));
  });

  it('turned off, a schedule needs no group', async () => {
    const { user, save, toggle, box, saveButton, card } = mount(scheduleOn({ newJoiners: false }));
    await user.click(box(S.existing));
    await user.click(toggle());
    expect(within(card()).queryByRole('status')).toBeNull();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].cards).toEqual(sent({}));
  });
});

describe('§4 a schedule that is on', () => {
  const rows = () => Object.fromEntries([...screen.getByTestId('automatic-scheduler-status').querySelectorAll('[data-row]')].map((row) => [row.getAttribute('data-row'), row.querySelector('dd')!.textContent]));

  it('says when it ran, how that went and when it runs next, on the Malaysian clock', () => {
    mount(scheduleOn());
    expect(rows()).toEqual({ status: 'Enabled', last: '28-Dec-2026, 12:00 AMPartially completedLeave added for 1,006 employees. 1 failed.', next: '29-Dec-2026, 12:00 AM' });
    expect(screen.getByTestId('automatic-scheduler-state')).toHaveTextContent('Enabled');
    expect(screen.queryByTestId('automatic-scheduler-first-run')).toBeNull();
    const link = within(screen.getByTestId('automatic-scheduler-status')).getByRole('link', { name: 'View Execution Records' });
    expect(link).toHaveAttribute('href', `/admin/leave-config/generate/history?runsExecution=scheduler&runsLeaveType=${SCHEDULED_TYPE}`);
  });

  it('not run yet, and nobody has heard from the scheduler: it says so instead of promising an hour', () => {
    mount(scheduleOn({ last: null, next: null }));
    expect(rows()).toEqual({ status: 'Enabled', last: 'Not run yet', next: 'The scheduler is not running. Contact support.' });
  });

  it('an administrator of some companies reads when, and no figures of the others', () => {
    mount(scheduleOn({ last: { at: '2026-12-27T16:00:00.000Z', status: 'completed', added: null, failed: null } }));
    expect(rows().last).toBe('28-Dec-2026, 12:00 AMCompleted');
  });

  it('turned off after it ran: the last run stays, and there is no next one', () => {
    mount(scheduleOn({ enabled: false, next: null }));
    expect(rows()).toMatchObject({ status: 'Disabled', next: '–' });
    expect(screen.getByTestId('automatic-scheduler-first-run')).toBeVisible();
  });
});

describe('§5 leave types it cannot be on', () => {
  /** `no_method` is a leave type nobody has given an earning method. */
  const unable = (block: 'no_method' | 'inactive', schedule = scheduleView({ block })) =>
    mount(schedule, 'en', en, undefined, { annual: false, accrualMethod: block === 'no_method' ? null : 'earned_monthly' });
  it.each(['no_method', 'inactive'] as const)('%s: everything is greyed out, the reason is under the switch and nothing can be sent', (block) => {
    const { toggle, time, box, saveButton } = unable(block);
    expect(toggle()).toBeDisabled();
    expect(screen.getByTestId('automatic-scheduler-blocked')).toBeVisible();
    expect(toggle()).toHaveAccessibleDescription(S.refused[block]);
    expect(time()).toBeDisabled();
    for (const name of [S.existing, S.newJoiners]) expect(box(name)).toBeDisabled();
    expect(screen.queryByTestId('automatic-scheduler-first-run')).toBeNull();
    expect(saveButton()).toBeDisabled();
  });

  const pick = async (user: ReturnType<typeof mount>['user'], field: string, value: string) => {
    await user.click(screen.getByRole('combobox', { name: field }));
    await user.click(screen.getByRole('listbox').querySelector(`[data-value="${value}"]`) as HTMLElement);
  };
  const SUB = en.admin.leave.subStep;
  it('80f9d462: an earning method chosen on the page wakes it before Save, and both are sent in one save, the method first', async () => {
    const { user, save, toggle, box, saveButton } = unable('no_method');
    await pick(user, SUB.earningMethodLabel, 'yearly');
    expect(toggle()).toBeEnabled();
    expect(screen.queryByTestId('automatic-scheduler-blocked')).toBeNull();
    await user.click(toggle());
    await user.click(box(S.existing));
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].cards.map((card) => card.kind)).toEqual(['rules', 'schedule']);
  });

  it('80f9d462: Event / Lifetime Quota chosen on the page greys one that is on, says why and sends nothing for it; taking it back wakes it', async () => {
    const { user, toggle, card, save, saveButton } = mount(scheduleOn());
    await pick(user, SUB.yearTypeLabel, 'event');
    expect(toggle()).toBeDisabled();
    expect(toggle()).toHaveAccessibleDescription('This leave type is given for each event, so there is no yearly leave to add.');
    const form = card().querySelector('form')!;
    expect(Object.fromEntries(new FormData(form))).toEqual(Object.fromEntries(sent({ scheduleEnabled: '1', scheduleExisting: '1', scheduleNewJoiners: '1' })[0]!.entries));
    await user.type(screen.getByRole('spinbutton', { name: SUB.eventDaysPerEvent }), '3');
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].cards.map((sentCard) => sentCard.kind), 'the save of the cycle turns the schedule off by itself').toEqual(['type']);
    await pick(user, SUB.yearTypeLabel, 'c2c');
    expect(toggle()).toBeEnabled();
    expect(toggle()).toBeChecked();
  });

  it('one that is still on can be turned off all the same', () => {
    const { toggle } = mount(scheduleOn({ block: 'inactive' }));
    expect(toggle()).toBeEnabled();
    expect(screen.queryByTestId('automatic-scheduler-blocked')).toBeNull();
  });

  it.each(['event', 'no_balance', 'replacement_credit', 'inactive', 'no_method'] as ScheduleBlock[])('turned off by the system (%s): it says when and why', (reason) => {
    mount(scheduleView({ stopped: { reason, at: '2026-12-28T06:35:00.000Z' } }));
    expect(screen.getByTestId('automatic-scheduler-stopped')).toHaveTextContent(S.stopped[reason].replace('{when}', '28-Dec-2026, 2:35 PM'));
  });
});

describe('§6 six languages', () => {
  it.each(LOCALES)('%s: every word of every state is there, in its own language', (locale, messages) => {
    const words = messages.admin.leaveTypeSchedule;
    for (const schedule of [scheduleView(), scheduleView({ monthlyRun: true }), scheduleOn(), scheduleOn({ last: null, next: null }), scheduleView({ block: 'inactive' }), scheduleView({ stopped: { reason: 'event', at: '2026-12-28T06:35:00.000Z' } })]) {
      const { errors, card, toggle } = mount(schedule, locale, messages);
      expect(errors).toEqual([]);
      expect(within(card()).getByRole('heading', { name: words.title })).toBeVisible();
      expect(toggle()).toBeInTheDocument();
      expect(card().textContent).not.toMatch(/[{}<>]|admin\./);
      if (schedule.monthlyRun) expect(card()).toHaveTextContent(words.monthlyRun);
      if (locale !== 'en') for (const key of ['title', 'monthlyRun'] as const) expect(words[key]).not.toBe(S[key]);
      cleanup();
    }
  });
});

describe('§7 Daily Accrual', () => {
  const daily = (annual: boolean, schedule: LeaveTypeScheduleView, locale = 'en', messages = en) => mount(schedule, locale, messages, undefined, { annual, accrualMethod: 'earned_daily' });
  const note = () => screen.queryByTestId('automatic-scheduler-to-full');

  it('says that the days are added on the last day of each month, also before it is turned on', () => {
    for (const schedule of [scheduleView(), scheduleOn()]) {
      const { toggle } = daily(false, schedule);
      expect(toggle()).toHaveAccessibleDescription('Runs every day at the time below. The days are added on the last day of each month.');
      expect(note(), 'only for Annual Leave').toBeNull();
      cleanup();
    }
    expect(mount(scheduleOn()).toggle(), 'and for no other earning method').toHaveAccessibleDescription('Runs every day at the time below.');
  });

  it('Annual Leave that is on: run Generate Entitlement before it becomes Yearly Accrual on the 1st day of the year in mid-month', () => {
    daily(true, scheduleOn());
    expect(note()).toHaveTextContent('Before you change this leave type to Yearly Accrual on the 1st day of the year during a month, run Generate Entitlement first. The days earned since the last month end are not added otherwise.');
    expect(within(note()!).getByRole('link', { name: 'Generate Entitlement' })).toHaveAttribute('href', '/admin/leave-config/generate');
    cleanup();
    daily(true, scheduleView());
    expect(note(), 'nothing waits while it is off').toBeNull();
    cleanup();
    mount(scheduleOn(), 'en', en, undefined, { annual: true, accrualMethod: 'earned_monthly' });
    expect(note(), 'nothing waits with another earning method').toBeNull();
  });

  it.each(LOCALES)('%s: both sentences are there', (locale, messages) => {
    const { card, errors } = daily(true, scheduleOn(), locale, messages);
    expect(errors).toEqual([]);
    const words = messages.admin.leaveTypeSchedule;
    expect(card()).toHaveTextContent(words.dailyMonthEnd);
    expect(note()).toHaveTextContent(words.dailyToFull.replace(/<[^>]*>/g, ''));
    if (locale !== 'en') for (const key of ['dailyMonthEnd', 'dailyToFull'] as const) expect(words[key]).not.toBe(S[key]);
  });
});
