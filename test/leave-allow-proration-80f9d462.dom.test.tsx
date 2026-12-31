/**
 * Board 80f9d462, revision 5: ALLOW PRORATION ON LEAVE POLICY, rendered in the leave type's own page with the shipping catalogues, and
 * saved with the tab's one Save.
 *
 *  §1 two ticks under the scheduler, both on as they start, and the calculation in words;
 *  §2 what is sent: the two ticks, and only when one was changed;
 *  §3 why a tick is grey, by what is stored and by what is chosen on the page, and that it keeps what HR chose;
 *  §4 what the Earning Method says new joiners receive follows the tick at once;
 *  §5 six languages.
 *
 * The rule itself is test/leave-proration-80f9d462.test.ts, the save test/leave-proration-save-80f9d462-db.test.ts. Fictional names only.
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
import type { LeaveTypeProrationView } from '../core/leave-type-proration';
import { SCHEDULED_TYPE, prorationView, scheduleOn, scheduleView } from './helpers/automatic-scheduler-screens';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

type Messages = typeof en;
const LOCALES = [['en', en], ['ms', ms], ['ta', ta], ['th', th], ['vi', vi_], ['zh', zh]] as unknown as [string, Messages][];
const P = en.admin.leaveTypeProration;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

type Own = { cycle?: 'a2a' | 'a2c' | 'c2c' | 'event' | null; method?: 'grant_on_hire_prorated' | 'earned_monthly' | 'earned_daily' | 'earned_yearly_end'; scheduleIsOn?: boolean };
function mount(proration: LeaveTypeProrationView | null = prorationView(), own: Own = {}, locale = 'en', messages: Messages = en) {
  const errors: string[] = [];
  const save = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  const cycle = own.cycle === undefined ? 'c2c' : own.cycle;
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages as never} onError={(e) => errors.push(String(e.message ?? e))}>
      <LeaveTypeTabs
        type={replacementLeaveType({ id: SCHEDULED_TYPE, name: 'Fictional Study Leave', code: 'STUDY_FIC', role: null, yearCycleOverride: cycle,
          ...(cycle === 'event' ? { eventDaysPerEvent: '3' } : {}), rules: { accrualMethod: own.method ?? 'grant_on_hire_prorated', accrualDay: 1, accrualUnconfigured: null } } as never)}
        sweep={{ leaveTypeName: 'Fictional Study Leave', annualLeave: false, earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        view="policy"
        schedule={own.scheduleIsOn ? scheduleOn() : scheduleView(cycle === 'event' ? { block: 'event' } : {})}
        proration={proration}
        isAnnualLeave={false}
        updateTypeAction={() => {}}
        setTypeRulesAction={() => {}}
        saveTabAction={save}
      />
    </NextIntlClientProvider>,
  );
  const words = messages.admin.leaveTypeProration;
  const box = () => screen.getByTestId('allow-proration');
  const tick = (name: string) => within(box()).getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${name}`) });
  return {
    errors, save, box,
    user: userEvent.setup(),
    joiners: () => tick(words.joiners),
    leavers: () => tick(words.leavers),
    why: () => screen.getByTestId('allow-proration-why'),
    release: () => screen.getByTestId('earning-release'),
    saveButton: () => within(screen.getByTestId('tab-save-bar')).getByRole<HTMLButtonElement>('button', { name: messages.admin.leave.save }),
  };
}
/** The line somebody reads: every line it may become has its room, and only the one in force is not hidden from a screen reader. */
const read = (element: HTMLElement) => [...element.querySelectorAll('*')].filter((e) => !e.children.length && !e.closest('[aria-hidden="true"]')).map((e) => e.textContent).join(' ').trim();
const sent = (joiners: string, leavers: string) => [{ kind: 'proration', entries: [['id', SCHEDULED_TYPE], ['prorateJoiners', joiners], ['prorateLeavers', leavers]] }];

describe('§1 what HR reads', () => {
  it('two ticks under the scheduler, on as they start, with the calculation and its example', () => {
    const { box, joiners, leavers, why, saveButton, errors } = mount();
    expect(box().tagName).toBe('FIELDSET');
    expect(within(box()).getAllByRole('checkbox')).toHaveLength(2);
    expect([joiners().checked, leavers().checked, joiners().disabled, leavers().disabled]).toEqual([true, true, false, false]);
    expect(screen.getByTestId('automatic-scheduler').compareDocumentPosition(joiners()) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY)).toBeTruthy();
    expect(read(why())).toBe('These ticks also count while the scheduler is off, because Generate Entitlement follows them too.');
    expect(why()).not.toHaveAttribute('data-why');
    const words = screen.getByTestId('allow-proration-explained');
    expect(words).toHaveTextContent('Calculation: the year’s days ÷ 365 × the days employed in the year. Entitlement Rounding is applied last.');
    expect(words).toHaveTextContent('joining on 1 October gives 3.02 days. With 30 June as the last day, 5.95 days are kept.');
    expect(saveButton()).toBeDisabled();
    expect(errors).toEqual([]);
  });

  it('can be used while the scheduler is off, and is not there for a leave type without days of its own', () => {
    const { joiners } = mount(prorationView(), { scheduleIsOn: false });
    expect(joiners()).toBeEnabled();
    cleanup();
    mount(prorationView(), { scheduleIsOn: true });
    expect(screen.getByTestId('allow-proration')).toBeVisible();
    cleanup();
    mount(null);
    expect(screen.queryByTestId('allow-proration')).toBeNull();
  });
});

describe('§2 what is sent', () => {
  it.each([['joiners', '0', '1'], ['leavers', '1', '0']] as const)('%s cleared: one card with both ticks as they are now', async (which, joiners, leavers) => {
    const m = mount();
    await m.user.click(m[which]());
    await waitFor(() => expect(m.saveButton()).toBeEnabled());
    await m.user.click(m.saveButton());
    await waitFor(() => expect(m.save).toHaveBeenCalledOnce());
    expect(m.save.mock.calls[0]![0]).toEqual({ leaveTypeId: SCHEDULED_TYPE, tab: 'policy', cards: sent(joiners, leavers) });
  });

  it('put back as it was: there is nothing to save', async () => {
    const m = mount(prorationView({ leavers: false }));
    await m.user.click(m.leavers());
    await waitFor(() => expect(m.saveButton()).toBeEnabled());
    await m.user.click(m.leavers());
    await waitFor(() => expect(m.saveButton()).toBeDisabled());
    expect(m.save).not.toHaveBeenCalled();
  });
});

describe('§3 why a tick is grey', () => {
  const cases: [string, Partial<LeaveTypeProrationView>, Own, string, [boolean, boolean]][] = [
    ['Anniversary Year', {}, { cycle: 'a2a' }, P.why.anniversary, [true, true]],
    ['the company’s own cycle, where it is the anniversary', { companyCycle: 'anniversary' }, { cycle: null }, P.why.anniversary, [true, true]],
    ['Event / Lifetime Quota', {}, { cycle: 'event' }, P.why.event, [true, true]],
    ['Monthly Accrual', {}, { method: 'earned_monthly' }, P.why.earned, [true, true]],
    ['Daily Accrual', {}, { method: 'earned_daily' }, P.why.earned, [true, true]],
    ['Yearly Accrual on the last day of the year', {}, { method: 'earned_yearly_end' }, P.why.earned_leavers, [false, true]],
  ];
  it.each(cases)('%s', (_name, view, own, words, grey) => {
    const { joiners, leavers, why } = mount(prorationView(view), own);
    expect([joiners().disabled, leavers().disabled]).toEqual(grey);
    expect([joiners().checked, leavers().checked], 'the ticks stay as HR left them').toEqual([true, true]);
    expect(read(why())).toBe(words);
  });

  it('a legal minimum: both ticks are off and cannot be set, whatever is stored', () => {
    const { joiners, leavers, why } = mount(prorationView({ keepsFullDays: true }));
    expect([joiners().checked, leavers().checked, joiners().disabled, leavers().disabled]).toEqual([false, false, true, true]);
    expect(read(why())).toBe('The system treats the days of this leave type as a legal minimum, so everyone receives them in full.');
  });

  it.each([['a2c'], ['c2c'], [null]] as const)('leave cycle %s of a calendar company, given up front: both can be used', (cycle) => {
    const { joiners, leavers } = mount(prorationView(), { cycle });
    expect([joiners().disabled, leavers().disabled]).toEqual([false, false]);
  });
});

describe('§4 what new joiners receive', () => {
  it('follows the tick before it is saved', async () => {
    const m = mount();
    const part = 'Employees receive the year’s days on 1 January. New joiners receive the part of the year from their joining date.';
    expect(read(m.release())).toBe(part);
    await m.user.click(m.joiners());
    await waitFor(() => expect(read(m.release())).toBe('Employees receive the year’s days on 1 January. New joiners receive the full year’s days when they join.'));
    await m.user.click(m.leavers());
    await m.user.click(m.joiners());
    await waitFor(() => expect(read(m.release())).toBe(part));
  });

  it('a grey tick promises nothing: with Anniversary Year new joiners receive the full days', () => {
    const { release } = mount(prorationView(), { cycle: 'a2a' });
    expect(read(release())).toContain(en.admin.leaveConfigTypes.releaseJoiners.year_start_full);
  });
});

it.each(LOCALES)('§5 %s: every word is there, and the ticks can be found by their names', (locale, messages) => {
  for (const own of [{}, { cycle: 'a2a' }, { cycle: 'event' }, { method: 'earned_monthly' }, { method: 'earned_yearly_end' }] as Own[]) {
    const { box, joiners, leavers, errors } = mount(prorationView(), own, locale, messages);
    expect(joiners()).toBeInTheDocument();
    expect(leavers()).toBeInTheDocument();
    expect(box().textContent).not.toMatch(/admin\.|\{\w+\}/);
    expect(errors).toEqual([]);
    cleanup();
  }
});
