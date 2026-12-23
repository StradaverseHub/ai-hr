/**
 * b19e17cd (revision 2) — the two half-day choices, RENDERED, on the apply form and in the Edit dialog, under the
 * shipping catalogues with next-intl's onError collected so a missing key fails here.
 *
 *  - Start date: Full Day or Second Half (PM). End date: Full Day or First Half (AM). Both start as Full Day.
 *  - Shown for a full-day leave, each only when the leave type offers that half; never for Maternity or Emergency Leave.
 *    Greyed out until the end date is later than the start date (revision 3). A single-date application keeps its own
 *    duration choice.
 *  - What is posted is `startHalf` / `endHalf`, always present, so an edit that hides a choice clears it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { LeaveDurationFields, type LeavePreview, type LeaveTypeOption } from '../components/leave-duration-fields';
import { EditLeaveDialog } from '../components/leave/edit-leave-dialog';
import { halfDayEdgeFromForm } from '../lib/leave-duration';

const CATALOGUES = { en, ms } as const;
type Locale = keyof typeof CATALOGUES;
const START = '2027-01-13';
const END = '2027-01-20';

const ANNUAL: LeaveTypeOption = { id: '11111111-1111-4111-8111-111111111111', label: 'Annual Leave', code: 'ANNUAL', durations: ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] };
const AFTERNOON_ONLY: LeaveTypeOption = { ...ANNUAL, id: '22222222-2222-4222-8222-222222222222', label: 'Afternoon type', durations: ['full_day', 'half_day_pm'] };
const MORNING_ONLY: LeaveTypeOption = { ...ANNUAL, id: '33333333-3333-4333-8333-333333333333', label: 'Morning type', durations: ['full_day', 'half_day_am'] };
const WHOLE_DAYS: LeaveTypeOption = { ...ANNUAL, id: '44444444-4444-4444-8444-444444444444', label: 'Whole days type', durations: null };
const MATERNITY: LeaveTypeOption = { ...ANNUAL, id: '55555555-5555-4555-8555-555555555555', label: 'Maternity', code: 'MATERNITY' };
const EMERGENCY: LeaveTypeOption = { ...ANNUAL, id: '66666666-6666-4666-8666-666666666666', label: 'Emergency', code: 'EMERGENCY' };

type PreviewInput = { halfDayEdge?: string; startDate: string; endDate: string };

afterEach(cleanup);

/** The preview the server would give for 13–20 Jan 2027 on a Monday–Friday week, written out by hand. */
const previewOf = (p: PreviewInput): LeavePreview => ({
  days: p.halfDayEdge === 'both' ? 5 : p.halfDayEdge ? 5.5 : 6,
  balanceAvailable: 14,
  balanceAfter: 9,
  hasHalfScheduleDate: false,
  isEmergencySplit: false,
  dayRows: [
    { date: START, status: 'working_day', days: p.halfDayEdge === 'first' || p.halfDayEdge === 'both' ? 0.5 : 1 },
    { date: '2027-01-14', status: 'working_day', days: 1 },
    { date: '2027-01-16', status: 'rest_day', days: 0 },
    { date: END, status: 'working_day', days: p.halfDayEdge === 'last' || p.halfDayEdge === 'both' ? 0.5 : 1 },
  ],
});

function mountApply(types: LeaveTypeOption[], over: { locale?: Locale; start?: string; end?: string; preview?: (p: PreviewInput) => LeavePreview } = {}) {
  const errors: string[] = [];
  const locale = over.locale ?? 'en';
  const action = vi.fn(async (p: PreviewInput) => (over.preview ?? previewOf)(p));
  const view = render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(e) => errors.push(String(e.message ?? e))}>
      <form>
        <LeaveDurationFields
          types={types}
          ownEmploymentId="emp-1"
          startDefault={over.start ?? START}
          endDefault={over.end ?? END}
          action={action}
          summaryAction={async () => null}
        />
      </form>
    </NextIntlClientProvider>,
  );
  const posted = () => new FormData(view.container.querySelector('form')!);
  return { view, errors, action, posted };
}
const startChoice = () => screen.queryByRole('radiogroup', { name: 'Start date session' });
const endChoice = () => screen.queryByRole('radiogroup', { name: 'End date session' });
/** The one line a reader sees under each date; the other wordings only hold its height. */
const hints = () => [...document.querySelectorAll('[data-half-day-end] p')].map((p) => {
  const seen = [...p.querySelectorAll('span')].filter((s) => s.getAttribute('aria-hidden') === 'false' && !s.className.includes('invisible'));
  expect(seen).toHaveLength(1);
  return seen[0].textContent;
});
const labels = (group: HTMLElement | null) => within(group!).getAllByRole('radio').map((r) => [r.textContent, r.getAttribute('aria-checked')]);

describe('the apply form', () => {
  it('offers Full Day or Second Half (PM) under the start date and Full Day or First Half (AM) under the end date, both Full Day at first', async () => {
    const { errors, action, posted } = mountApply([ANNUAL]);
    expect(labels(startChoice())).toEqual([['Full Day', 'true'], ['Second Half (PM)', 'false']]);
    expect(labels(endChoice())).toEqual([['Full Day', 'true'], ['First Half (AM)', 'false']]);
    expect([posted().get('startHalf'), posted().get('endHalf')]).toEqual(['', '']);
    expect(halfDayEdgeFromForm(posted())).toBeNull();
    // The single "Half day" choice is gone.
    expect(posted().has('halfDayEdge')).toBe(false);
    expect(screen.queryByText('Half day')).toBeNull();
    await waitFor(() => expect(action).toHaveBeenCalled());
    expect(action.mock.calls[0][0]).not.toHaveProperty('halfDayEdge');
    expect(errors).toEqual([]);
  });

  it('takes both halves on one application: posts them, previews them and says so in the day rows', async () => {
    const user = userEvent.setup();
    const { errors, action, posted, view } = mountApply([ANNUAL]);
    await user.click(within(startChoice()!).getByRole('radio', { name: 'Second Half (PM)' }));
    expect(halfDayEdgeFromForm(posted())).toBe('first');
    expect(hints()).toEqual(['On leave for the afternoon only; works the morning.', 'Whole day on leave.']);
    await user.click(within(endChoice()!).getByRole('radio', { name: 'First Half (AM)' }));
    expect(halfDayEdgeFromForm(posted())).toBe('both');
    expect(hints()).toEqual(['On leave for the afternoon only; works the morning.', 'On leave for the morning only; back for the afternoon.']);
    await waitFor(() => expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ halfDayEdge: 'both', startDate: START, endDate: END })));
    await waitFor(() => expect(view.container.textContent).toContain('Total: 5 day(s)'));
    const applied = [...view.container.querySelectorAll('details tbody tr')].map((row) => row.lastElementChild!.textContent);
    expect(applied).toEqual(['Yes (0.50) · Second Half (PM)', 'Yes', 'No', 'Yes (0.50) · First Half (AM)']);
    // Back to a full day at the start: only the end stays a half.
    await user.click(within(startChoice()!).getByRole('radio', { name: 'Full Day' }));
    expect(halfDayEdgeFromForm(posted())).toBe('last');
    expect(errors).toEqual([]);
  });

  it('greys out both choices, and posts neither half, when the two dates are the same', async () => {
    const user = userEvent.setup();
    const { posted, view } = mountApply([ANNUAL]);
    await user.click(within(startChoice()!).getByRole('radio', { name: 'Second Half (PM)' }));
    fireEvent.change(view.container.querySelector('input[name="endDate"]')!, { target: { value: START } });
    expect(labels(startChoice())).toEqual([['Full Day', 'true'], ['Second Half (PM)', 'false']]);
    for (const group of [startChoice(), endChoice()]) for (const r of within(group!).getAllByRole('radio')) expect(r).toBeDisabled();
    expect(hints()).toEqual(['Needs a later end date.', 'Needs a later end date.']);
    expect([posted().get('startHalf'), posted().get('endHalf')]).toEqual(['', '']);
    // The single-date duration choice is what it was.
    const duration = view.container.querySelector('select[name="durationType"]') as HTMLSelectElement;
    expect([...duration.options].map((o) => o.textContent)).toEqual(['Full day', 'First Half', 'Second Half', 'Hourly']);
    fireEvent.change(duration, { target: { value: 'half_day_am' } });
    expect(startChoice()).toBeNull();
    expect(halfDayEdgeFromForm(posted())).toBeNull();
  });

  it('follows the leave type: each half only when it is ticked, neither without halves, Maternity or Emergency', () => {
    const shown = (type: LeaveTypeOption) => {
      const { view } = mountApply([type]);
      const out = [startChoice() !== null, endChoice() !== null];
      view.unmount();
      return out;
    };
    expect(shown(AFTERNOON_ONLY)).toEqual([true, false]);
    expect(shown(MORNING_ONLY)).toEqual([false, true]);
    expect(shown(WHOLE_DAYS)).toEqual([false, false]);
    expect(shown(MATERNITY)).toEqual([false, false]);
    expect(shown(EMERGENCY)).toEqual([false, false]);
  });

  it('names every half-day date the leave type does not count', async () => {
    const { view } = mountApply([ANNUAL], {
      start: '2027-01-16',
      end: '2027-01-24',
      preview: (p) => ({ ...previewOf(p), halfDayEdgeNotWorkingDay: [{ date: '2027-01-16', edge: 'first' }, { date: '2027-01-24', edge: 'last' }] }),
    });
    const alert = await screen.findByRole('alert');
    expect([...alert.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'The start date of this leave (Sat 16-Jan-2027) is not a working day, so it cannot be a half day. Start the leave on a working day.',
      'The end date of this leave (Sun 24-Jan-2027) is not a working day, so it cannot be a half day. End the leave on a working day.',
    ]);
    expect(view.container.textContent).not.toContain('First day: afternoon off');
  });

  it('reads in Malay with no key missing', async () => {
    const user = userEvent.setup();
    const { errors, posted } = mountApply([ANNUAL], { locale: 'ms' });
    const words = ms.leave.halfDayEdge;
    await user.click(within(screen.getByRole('radiogroup', { name: words.startLabel })).getByRole('radio', { name: words.startPm }));
    await user.click(within(screen.getByRole('radiogroup', { name: words.endLabel })).getByRole('radio', { name: words.endAm }));
    expect(halfDayEdgeFromForm(posted())).toBe('both');
    expect(errors).toEqual([]);
  });
});

/**
 * b19e17cd (revision 3) — "remove the bouncy effect when clicking the date input / start session". jsdom has no layout, so
 * these hold the causes: every part that used to come and go stays on screen while the days are counted again, and a
 * figure or a consent box that no longer matches the choices is never shown.
 */
describe('the form keeps still while the days are counted again', () => {
  const total = () => screen.getByTestId('leave-total');
  type Reply = LeavePreview | null | Error;
  /** Answers only when told to, so the time between a click and its answer can be looked at. */
  function mountHeld(types: LeaveTypeOption[] = [ANNUAL], over: { start?: string; end?: string; onZero?: (z: boolean) => void } = {}) {
    const waiting: ((r?: Reply) => void)[] = [];
    const action = vi.fn((input: PreviewInput) => new Promise<LeavePreview | null>((resolve, reject) => {
      waiting.push((r = previewOf(input)) => (r instanceof Error ? reject(r) : resolve(r)));
    }));
    const view = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <form>
          <LeaveDurationFields types={types} ownEmploymentId="emp-1" startDefault={over.start ?? START} endDefault={over.end ?? END}
            action={action} summaryAction={async () => null} onZeroDaysChange={over.onZero} />
        </form>
      </NextIntlClientProvider>,
    );
    const answer = async (n: number, r?: Reply) => {
      await waitFor(() => expect(waiting).toHaveLength(n));
      await act(async () => waiting[n - 1](r));
    };
    const pick = (name: string, value: string) => fireEvent.change(view.container.querySelector(`[name="${name}"]`)!, { target: { value } });
    const details = () => view.container.querySelector('details');
    return { view, answer, pick, details };
  }

  it('keeps the total box and the day list while a half day is counted, and never shows the old total', async () => {
    const user = userEvent.setup();
    const { answer, details } = mountHeld();
    const box = total();
    expect(box).toHaveTextContent(/^Updating…$/);
    await answer(1);
    expect(box).toHaveTextContent('Total: 6 day(s)');
    expect(box).toHaveAttribute('aria-busy', 'false');
    const list = details()!;

    await user.click(within(startChoice()!).getByRole('radio', { name: 'Second Half (PM)' }));
    expect(box).toHaveTextContent(/^Updating…$/);
    expect(box).toHaveAttribute('aria-busy', 'true');
    // The same elements, not ones that were removed and drawn again; the rows still say what they were counted for.
    expect([total(), details()]).toEqual([box, list]);
    expect(list.querySelector('tbody tr td:last-child')).toHaveTextContent(/^Yes$/);
    expect(list).not.toHaveTextContent('Total:');

    await answer(2);
    expect(box).toHaveTextContent('Total: 5.5 day(s)');
    expect([total(), details()]).toEqual([box, list]);
    expect(list.querySelector('tbody tr td:last-child')).toHaveTextContent('Yes (0.50) · Second Half (PM)');
  });

  it('keeps them while a date is counted, and reads a dash when no answer comes', async () => {
    const { answer, pick, details } = mountHeld();
    await answer(1);
    const list = details();
    pick('endDate', '2027-01-21');
    expect(total()).toHaveTextContent(/^Updating…$/);
    expect(details()).toBe(list);
    await answer(2, new Error('network'));
    expect(total()).toHaveTextContent(/^—$/);
    expect(total()).toHaveAttribute('aria-busy', 'false');
    expect(details()).toBeNull();
    pick('endDate', END);
    await answer(3, null);
    expect(total()).toHaveTextContent(/^—$/);
  });

  it('drops the day list for another leave type and for dates that make no leave', async () => {
    const { answer, pick, details } = mountHeld([ANNUAL, WHOLE_DAYS]);
    await answer(1);
    pick('leaveTypeId', WHOLE_DAYS.id);
    expect(details()).toBeNull();
    await answer(2);
    expect(details()).not.toBeNull();
    pick('endDate', '2027-01-01');
    expect(details()).toBeNull();
    expect(total()).toHaveTextContent(/^—$/);
  });

  it('decides on a current answer only: a consent tick and the zero-day block go at once when a date changes', async () => {
    const onZero = vi.fn();
    const { view, answer, pick } = mountHeld([ANNUAL], { onZero });
    await answer(1, { ...previewOf({ startDate: START, endDate: END }), days: 0,
      overrides: [{ action: 'split_unpaid', consentToken: 'token-1', needsConsent: true, paidDays: 4, unpaidDays: 2 }] } as unknown as LeavePreview);
    expect(onZero).toHaveBeenLastCalledWith(true);
    expect(view.container.querySelector('input[name="overrideConsent"]')).not.toBeNull();
    pick('endDate', '2027-01-21');
    expect(onZero).toHaveBeenLastCalledWith(false);
    expect(view.container.querySelector('input[name="overrideConsent"]')).toBeNull();
  });

  it('has every part in place before any date is chosen', () => {
    mountHeld([ANNUAL], { start: '', end: '' });
    expect(total()).toHaveTextContent(/^—$/);
    expect(hints()).toEqual(['Needs a later end date.', 'Needs a later end date.']);
  });
});

describe('the Edit dialog', () => {
  const openEdit = async (halfDayEdge: string | null) => {
    const user = userEvent.setup();
    const errors: string[] = [];
    render(
      <NextIntlClientProvider locale="en" messages={en} onError={(e) => errors.push(String(e.message ?? e))}>
        <EditLeaveDialog
          leaveRequestId="77777777-7777-4777-8777-777777777777"
          types={[ANNUAL, WHOLE_DAYS].map(({ id, label, durations, code }) => ({ id, label, durations, code }))}
          current={{ leaveTypeId: ANNUAL.id, durationType: 'full_day', startDate: START, endDate: END, halfDayEdge }}
          submitAction={() => {}}
        />
      </NextIntlClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: en.leave.editButton }));
    const form = screen.getByRole('dialog').querySelector('form')!;
    return { user, errors, form, posted: () => new FormData(form) };
  };
  const checked = (group: HTMLElement | null) => within(group!).getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')?.textContent;

  it.each([
    ['first', 'Second Half (PM)', 'Full Day'],
    ['last', 'Full Day', 'First Half (AM)'],
    ['both', 'Second Half (PM)', 'First Half (AM)'],
    [null, 'Full Day', 'Full Day'],
  ])('opens a request stored as %s on %s and %s, and posts the same back', async (stored, start, end) => {
    const { posted, errors } = await openEdit(stored);
    expect([checked(startChoice()), checked(endChoice())]).toEqual([start, end]);
    expect(halfDayEdgeFromForm(posted())).toBe(stored);
    expect(errors).toEqual([]);
  });

  it('removes one half, and clears both when the leave type offers none', async () => {
    const { user, form, posted } = await openEdit('both');
    await user.click(within(endChoice()!).getByRole('radio', { name: 'Full Day' }));
    expect(halfDayEdgeFromForm(posted())).toBe('first');
    fireEvent.change(form.querySelector('select[name="leaveTypeId"]')!, { target: { value: WHOLE_DAYS.id } });
    expect([startChoice(), endChoice()]).toEqual([null, null]);
    expect(halfDayEdgeFromForm(posted())).toBeNull();
  });
});
