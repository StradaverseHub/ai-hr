/**
 * b19e17cd (revision 2) — the two half-day choices, RENDERED, on the apply form and in the Edit dialog, under the
 * shipping catalogues with next-intl's onError collected so a missing key fails here.
 *
 *  - Start date: Full Day or Second Half (PM). End date: Full Day or First Half (AM). Both start as Full Day.
 *  - Shown only for a full-day span over more than one date, each only when the leave type offers that half; never for
 *    Maternity or Emergency Leave. A single-date application keeps its own duration choice.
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
    expect(screen.getByText('On leave for the afternoon only; works the morning.')).toBeInTheDocument();
    await user.click(within(endChoice()!).getByRole('radio', { name: 'First Half (AM)' }));
    expect(halfDayEdgeFromForm(posted())).toBe('both');
    expect(screen.getByText('On leave for the morning only; back for the afternoon.')).toBeInTheDocument();
    await waitFor(() => expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ halfDayEdge: 'both', startDate: START, endDate: END })));
    await waitFor(() => expect(view.container.textContent).toContain('Total: 5 day(s)'));
    const applied = [...view.container.querySelectorAll('details tbody tr')].map((row) => row.lastElementChild!.textContent);
    expect(applied).toEqual(['Yes (0.50) · Second Half (PM)', 'Yes', 'No', 'Yes (0.50) · First Half (AM)']);
    // Back to a full day at the start: only the end stays a half.
    await user.click(within(startChoice()!).getByRole('radio', { name: 'Full Day' }));
    expect(halfDayEdgeFromForm(posted())).toBe('last');
    expect(errors).toEqual([]);
  });

  it('hides both choices, and posts neither half, when the two dates are the same', async () => {
    const user = userEvent.setup();
    const { posted, view } = mountApply([ANNUAL]);
    await user.click(within(startChoice()!).getByRole('radio', { name: 'Second Half (PM)' }));
    fireEvent.change(view.container.querySelector('input[name="endDate"]')!, { target: { value: START } });
    expect(startChoice()).toBeNull();
    expect(endChoice()).toBeNull();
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
 * these hold the causes: nothing that was on screen leaves it while a date or a half is being recounted, and every part
 * that comes and goes keeps its place.
 */
describe('the form keeps still while a choice is recounted', () => {
  const total = () => screen.getByTestId('leave-total');
  /** Answers only when told to, so the time between a click and its answer can be looked at. */
  function mountHeld(types: LeaveTypeOption[] = [ANNUAL], over: { start?: string; end?: string; onZero?: (z: boolean) => void } = {}) {
    const waiting: { input: PreviewInput; answer: (r?: LeavePreview | null) => void }[] = [];
    const action = vi.fn((input: PreviewInput) => new Promise<LeavePreview | null>((resolve) => {
      waiting.push({ input, answer: (r = previewOf(input)) => resolve(r) });
    }));
    const view = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <form>
          <LeaveDurationFields types={types} ownEmploymentId="emp-1" startDefault={over.start ?? START} endDefault={over.end ?? END}
            action={action} summaryAction={async () => null} onZeroDaysChange={over.onZero} />
        </form>
      </NextIntlClientProvider>,
    );
    const answerNext = async (n: number, r?: LeavePreview | null) => {
      await waitFor(() => expect(waiting).toHaveLength(n));
      await act(async () => waiting[n - 1].answer(r));
    };
    return { view, action, answerNext };
  }

  it('keeps the total and the day-by-day line while a half day is recounted, then shows the new figure', async () => {
    const user = userEvent.setup();
    const { view, answerNext } = mountHeld();
    await answerNext(1);
    expect(total()).toHaveTextContent('Total: 6 day(s)');
    expect(total()).toHaveAttribute('aria-busy', 'false');
    const details = view.container.querySelector('details')!;

    await user.click(within(startChoice()!).getByRole('radio', { name: 'Second Half (PM)' }));
    expect(total()).toHaveTextContent('Total: 6 day(s)');
    expect(total()).toHaveAttribute('aria-busy', 'true');
    // The same element, not one that was removed and drawn again.
    expect(view.container.querySelector('details')).toBe(details);

    await answerNext(2);
    expect(total()).toHaveTextContent('Total: 5.5 day(s)');
    expect(total()).toHaveAttribute('aria-busy', 'false');
    expect(view.container.querySelector('details')).toBe(details);
  });

  it('keeps them while a date is recounted', async () => {
    const { view, answerNext } = mountHeld();
    await answerNext(1);
    const details = view.container.querySelector('details')!;
    fireEvent.change(view.container.querySelector('input[name="endDate"]')!, { target: { value: '2027-01-21' } });
    expect(total()).toHaveTextContent('Total: 6 day(s)');
    expect(view.container.querySelector('details')).toBe(details);
    await answerNext(2, { ...previewOf({ startDate: START, endDate: '2027-01-21' }), days: 7 });
    expect(total()).toHaveTextContent('Total: 7 day(s)');
  });

  it('never shows the old figure for another leave type, or for dates that make no leave', async () => {
    const { view, answerNext } = mountHeld([ANNUAL, WHOLE_DAYS]);
    await answerNext(1);
    fireEvent.change(view.container.querySelector('select[name="leaveTypeId"]')!, { target: { value: WHOLE_DAYS.id } });
    expect(total()).not.toHaveTextContent('6 day(s)');
    await answerNext(2);
    expect(total()).toHaveTextContent('Total: 6 day(s)');
    fireEvent.change(view.container.querySelector('input[name="endDate"]')!, { target: { value: '2027-01-01' } });
    expect(total()).not.toHaveTextContent('6 day(s)');
    expect(total()).toHaveClass('invisible');
    expect(view.container.querySelector('details')).toBeNull();
  });

  it('blocks on zero days only by a current answer: a changed date lifts the block at once', async () => {
    const onZero = vi.fn();
    const { view, answerNext } = mountHeld([ANNUAL], { onZero });
    await answerNext(1, { ...previewOf({ startDate: START, endDate: END }), days: 0 });
    expect(onZero).toHaveBeenLastCalledWith(true);
    fireEvent.change(view.container.querySelector('input[name="endDate"]')!, { target: { value: '2027-01-21' } });
    expect(onZero).toHaveBeenLastCalledWith(false);
  });

  it('keeps the place of the total before any date, and of each hint while a full day is chosen', async () => {
    const user = userEvent.setup();
    const { view } = mountHeld([ANNUAL], { start: '', end: '' });
    expect(total()).toHaveClass('invisible');
    view.unmount();
    mountHeld();
    const hint = screen.getByText('On leave for the afternoon only; works the morning.');
    expect(hint).toHaveClass('invisible');
    expect(hint).toHaveAttribute('aria-hidden', 'true');
    await user.click(within(startChoice()!).getByRole('radio', { name: 'Second Half (PM)' }));
    expect(hint).not.toHaveClass('invisible');
    expect(hint).toHaveAttribute('aria-hidden', 'false');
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
