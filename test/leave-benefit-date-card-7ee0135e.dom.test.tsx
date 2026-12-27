/**
 * 7ee0135e revision 3, stage 1 — the Benefit Effective card and its View history, as HR uses them. The three server actions are
 * stand-ins here; their rules and figures are pinned against a real database in the other leave-benefit-date tests. Where the
 * fields sit is measured in a real browser: test/leave-benefit-date-card-7ee0135e.browser.test.tsx.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import { LeaveBenefitDateCard } from '../app/admin/personnel/[employmentId]/leave-benefit-date-card';
import type { LeaveBenefitDateHistoryAnswer, LeaveBenefitDatePreviewAnswer, LeaveBenefitDateSaveAnswer } from '../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import type { LeaveBenefitDatePreview } from '../lib/leave-benefit-date';
import { comparison, history, inUseNow, nextYearDate, toCome, toComeInUse, wrongDate } from './helpers/leave-benefit-date-preview';

const edge = vi.hoisted(() => ({ redraw: vi.fn(), success: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/admin/personnel/emp-fictional', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/action-navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/action-navigation')>()), redrawPageKeepingFrame: edge.redraw }));
vi.mock('sonner', () => ({ toast: { success: edge.success, error: vi.fn() } }));

const w = en.people.detail.benefitEffective;
type Ask = (input: { employmentId: string; benefitOn?: string }) => Promise<LeaveBenefitDatePreviewAnswer>;
type Save = Parameters<typeof LeaveBenefitDateCard>[0]['save'];
const ok = (preview: LeaveBenefitDatePreview): LeaveBenefitDatePreviewAnswer => ({ status: 'ok', preview });

async function open(p: { ask?: Ask; save?: Save; history?: () => Promise<LeaveBenefitDateHistoryAnswer>; inUse?: string | null; canEdit?: boolean; confirmWithinMs?: number } = {}) {
  const ask = vi.fn<Ask>(p.ask ?? (async () => ok(comparison())));
  const save = vi.fn<Save>(p.save ?? (async () => ({ status: 'saved', message: 'Saved.' })));
  const history = vi.fn(p.history ?? (async () => ({ status: 'ok', periods: [], dates: [] }) as LeaveBenefitDateHistoryAnswer));
  await act(async () => {
    render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">
        <LeaveBenefitDateCard employmentId="emp-fictional" gradeName="JG2" inUse={p.inUse ?? null} canEdit={p.canEdit ?? true} movementHref="/movement" tablesHref="/tables"
          preview={ask} save={save} history={history} askAfterMs={0} confirmWithinMs={p.confirmWithinMs} />
      </NextIntlClientProvider>,
    );
  });
  return { ask, save, history };
}
const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: w.follow });
const date = () => document.querySelector<HTMLInputElement>('input[type="date"]')!;
const reason = () => screen.getByLabelText<HTMLInputElement>(w.reasonLabel);
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: w.save });
const message = () => screen.getByTestId('benefit-effective-message');
const way = (which: 'not-ticked' | 'ticked') => screen.getByTestId(`benefit-effective-${which}`);
const badge = (which: 'not-ticked' | 'ticked') => screen.getByTestId(`benefit-effective-${which}-badge`).textContent;
const type = (value: string) => fireEvent.change(reason(), { target: { value } });
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const changeDate = async (value: string) => {
  fireEvent.change(date(), { target: { value } });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
};

beforeEach(() => { edge.redraw.mockReset(); edge.success.mockReset(); });

describe('the approved pictures', () => {
  it('not ticked: both ways side by side, the one in use marked, and nothing to save', async () => {
    const { ask, save } = await open();
    expect(ask).toHaveBeenCalledExactlyOnceWith({ employmentId: 'emp-fictional', benefitOn: undefined });
    expect(screen.getByDisplayValue('JG2')).toBeDisabled();
    expect(screen.getByText(/Since 01-Jul-2026\. Changes through Profile › Movement\./)).toBeVisible();
    expect(date().value).toBe('2026-10-01');
    expect(box().checked).toBe(false);
    expect(screen.getByRole('heading', { name: 'Leave days for 2026, both ways' })).toBeVisible();
    expect(within(way('not-ticked')).getByText('Not ticked')).toBeVisible();
    expect([badge('not-ticked'), badge('ticked')]).toEqual(['In use now', 'If you tick']);
    expect([way('not-ticked').dataset.chosen, way('ticked').dataset.chosen]).toEqual(['true', 'false']);
    expect(way('not-ticked')).toHaveTextContent('Annual Leave18.00 daysJG2 table, 18 days, for the whole year.Balance left12.00');
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Oct-2026');
    expect(way('ticked')).toHaveTextContent('Annual Leave15.00 days(3.00 fewer)JG1 table, 14 days, for January to September: 10.50.JG2 table, 18 days, for October to December: 4.50.Balance left9.00');
    expect(screen.getByTestId('benefit-effective-notes')).toHaveTextContent('Same either way today: Medical Leave 14.00. Change entitlement tables');
    expect(message()).toHaveTextContent(w.notUsed);
    expect([reason().disabled, button().disabled]).toEqual([true, true]);
    expect(screen.getByTestId('benefit-effective-change-tables')).toHaveAttribute('href', '/tables');
    expect(screen.getByTestId('benefit-effective-change-grade')).toHaveAttribute('href', '/movement');
    expect(save).not.toHaveBeenCalled();
  });

  it('ticked: the other box is marked, the message says what the balance becomes, and Save sends exactly what is shown', async () => {
    let saved = false;
    const { ask, save } = await open({ ask: async () => ok(saved ? inUseNow() : comparison()), save: async () => { saved = true; return { status: 'saved', message: 'Saved. Leave follows the benefit effective date 01-Oct-2026.' }; } });
    await click(box());
    // Ticking asks for nothing new: the figures on screen are the answer already.
    expect(ask).toHaveBeenCalledTimes(1);
    expect([badge('not-ticked'), badge('ticked')]).toEqual(['In use now', 'After Save']);
    expect([way('not-ticked').dataset.chosen, way('ticked').dataset.chosen]).toEqual(['false', 'true']);
    expect(message()).toHaveTextContent('Saving takes 3.00 days off the Annual Leave balance: 12.00 now, 9.00 after. Leave already taken does not change.');
    expect(button()).toBeDisabled();
    type('   ');
    expect(button()).toBeDisabled();
    type('Fictional letter');
    expect(button()).toBeEnabled();
    await click(button());
    expect(save).toHaveBeenCalledExactlyOnceWith({ employmentId: 'emp-fictional', ticked: true, benefitOn: '2026-10-01', reason: 'Fictional letter', fingerprint: 'fp-set', confirmBelowZero: false });
    expect(edge.success).toHaveBeenCalledExactlyOnceWith('Saved. Leave follows the benefit effective date 01-Oct-2026.');
    expect(edge.redraw).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(box().checked).toBe(true);
    expect(reason().value).toBe('');
    expect(badge('ticked')).toBe('In use now');
    expect(message()).toHaveTextContent(w.inUse);
  });

  it('in use, then unticked: the days come back', async () => {
    const { save } = await open({ inUse: '2026-10-01', ask: async () => ok(inUseNow()) });
    expect(box().checked).toBe(true);
    await click(box());
    expect([badge('not-ticked'), badge('ticked')]).toEqual(['After Save', 'In use now']);
    expect(message()).toHaveTextContent('Saving adds 3.00 days to the Annual Leave balance: 9.00 now, 12.00 after.');
    type('Fictional: agreed again');
    await click(button());
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ticked: false, fingerprint: 'fp-clear', reason: 'Fictional: agreed again' }));
  });
});

describe('a date still to come', () => {
  const APPLIES = 'Today the JG1 table applies. The JG2 table applies from 01-Oct-2026.';

  it('the ticked box says what applies today and what changes on which day, and the message what Save and the day itself do', async () => {
    await open({ ask: async () => ok(toCome()) });
    expect(screen.getByTestId('benefit-effective-to-come')).toHaveTextContent(APPLIES);
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Oct-2026');
    expect(way('ticked')).toHaveTextContent('Annual Leave15.00 days(3.00 fewer)JG1 table, 14 days, for January to September: 10.50.JG2 table, 18 days, for October to December: 4.50.Balance left9.00');
    // Leave given in full steps on the day: both figures and both days, and never "fewer".
    expect(way('ticked')).toHaveTextContent('Medical Leave14.00, then 18.00 daysJG1 table, 14 days, until 30-Sep-2026: 14.00.JG2 table, 18 days, from 01-Oct-2026: 18.00.Balance left14.00');
    expect(way('not-ticked')).toHaveTextContent('Medical Leave18.00 daysJG2 table, 18 days, for the whole year.Balance left18.00');
    expect(within(way('not-ticked')).queryByTestId('benefit-effective-to-come')).toBeNull();
    await click(box());
    expect(message()).toHaveTextContent('Saving takes 3.00 days off the Annual Leave balance: 12.00 now, 9.00 after.Saving takes 4.00 days off the Medical Leave balance: 18.00 now, 14.00 after. On 01-Oct-2026, 4.00 days are added. Leave already taken does not change.');
  });

  it('a move to a lower table: what the day takes off is said before HR saves', async () => {
    const [annual, medical] = toCome().ticked!;
    const set = toCome().set!;
    await open({ ask: async () => ok(toCome({
      ticked: [annual, { ...medical, days: 22, difference: 4, balance: 22, parts: [{ ...medical.parts[0], tableDays: 22, days: 22 }] }],
      set: { ...set, changes: [{ ...set.changes[1], days: 4, before: 18, after: 22 }] },
    })) });
    await click(box());
    expect(way('ticked')).toHaveTextContent('Medical Leave22.00, then 18.00 days');
    expect(message()).toHaveTextContent('Saving adds 4.00 days to the Medical Leave balance: 18.00 now, 22.00 after. On 01-Oct-2026, 4.00 days are taken off.');
  });

  it('saved: the card says which table applies until when, and that the change on the day is automatic', async () => {
    await open({ inUse: '2026-10-01', ask: async () => ok(toComeInUse()) });
    expect(badge('ticked')).toBe('In use now');
    expect(screen.getByTestId('benefit-effective-to-come')).toHaveTextContent(APPLIES);
    expect(message()).toHaveTextContent('Saved. The JG1 table applies until 30-Sep-2026. From 01-Oct-2026 the JG2 table applies automatically.');
    expect(message()).not.toHaveTextContent(w.inUse);
    // Unticking says what comes back now, and nothing about a day that will no longer come.
    await click(box());
    expect(message()).toHaveTextContent('Saving adds 4.00 days to the Medical Leave balance: 14.00 now, 18.00 after. Leave already taken does not change.');
    expect(message()).not.toHaveTextContent('01-Oct-2026');
  });

  it('a date in the next leave year: this year stays on the earlier table, and the next one is named', async () => {
    await open({ ask: async () => ok(nextYearDate()) });
    expect(screen.getByTestId('benefit-effective-to-come')).toHaveTextContent('Today the JG1 table applies. The JG2 table applies from 01-Apr-2027.');
    expect(way('ticked')).toHaveTextContent('Annual Leave14.00 days(4.00 fewer)JG1 table, 14 days, for the whole year.For 2027: 17.00 days.');
    expect(way('ticked')).toHaveTextContent('Medical Leave14.00 days(4.00 fewer)JG1 table, 14 days, for the whole year.JG2 table, 18 days, from 01-Apr-2027: 18.00.');
    await click(box());
    // The step is in another leave year, so it is not one of this year's balance.
    expect(message()).not.toHaveTextContent('01-Apr-2027');
  });

  it('the day before the date, on it and the day after', async () => {
    for (const [asOf, said] of [['2026-09-30', true], ['2026-10-01', false], ['2026-10-02', false]] as const) {
      const { ask } = await open({ ask: async () => ok(toCome({ asOf })) });
      expect(ask).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('benefit-effective-to-come') !== null, asOf).toBe(said);
      cleanup();
    }
  });
});

describe('the comparison and the date', () => {
  it('an answer that comes late to an earlier date is never shown', async () => {
    const answers: ((answer: LeaveBenefitDatePreviewAnswer) => void)[] = [];
    const { ask } = await open({ ask: (input) => (input.benefitOn === undefined ? Promise.resolve(ok(comparison())) : new Promise((resolve) => { answers.push(resolve); })) });
    await click(box());
    type('Fictional letter');
    await changeDate('2026-09-01');
    // While it is worked out nothing can be saved, and what HR entered stays.
    expect(message()).toHaveTextContent(w.working);
    expect([button().disabled, reason().value, box().checked]).toEqual([true, 'Fictional letter', true]);
    await changeDate('2026-11-01');
    expect(ask.mock.calls.map(([input]) => input.benefitOn)).toEqual([undefined, '2026-09-01', '2026-11-01']);
    const november = comparison({ benefitOn: '2026-11-01', set: { ...comparison().set!, fingerprint: 'fp-november' } });
    await act(async () => { answers[1](ok(november)); });
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Nov-2026');
    await act(async () => { answers[0](ok(comparison({ benefitOn: '2026-09-01' }))); });
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Nov-2026');
    expect(button()).toBeEnabled();
  });

  it.each([
    ['2026-06-30', wrongDate('dateBeforeGrade', '2026-06-30'), 'The date cannot be before the current Job Grade started (01-Jul-2026).'],
    ['2028-01-01', wrongDate('dateTooLate', '2028-01-01'), 'The date cannot be after 31-Dec-2027, the end of the next leave year.'],
    ['', wrongDate('dateMissing', null), w.refusal.dateMissing],
  ])('a date that cannot be saved (%s): said once the box is ticked, and Save is off', async (value, answer, said) => {
    await open({ ask: async (input) => ok(input.benefitOn === undefined ? comparison() : answer) });
    await changeDate(value);
    expect(message()).toHaveTextContent(w.notUsed);
    await click(box());
    expect(message()).toHaveTextContent(said);
    expect(way('ticked')).toHaveTextContent(w.noComparison);
    expect([reason().disabled, button().disabled]).toEqual([true, true]);
    // The ordinary figures stay readable.
    expect(way('not-ticked')).toHaveTextContent('18.00 days');
  });

  it('the figures could not be read: said, with Try again', async () => {
    let fail = true;
    await open({ ask: async () => (fail ? Promise.reject(new Error('offline')) : ok(comparison())) });
    expect(message()).toHaveTextContent(w.failed);
    expect(button()).toBeDisabled();
    fail = false;
    await click(within(message()).getByRole('button', { name: w.tryAgain }));
    expect(message()).toHaveTextContent(w.notUsed);
  });

  it.each(['noEarlierGrade', 'noCurrentGrade', 'earlierGradeNotRecorded', 'employeeLeft'] as const)('%s: the box and the date are off, and the reason is on the card', async (unavailable) => {
    await open({ ask: async () => ok(comparison({ unavailable, benefitOn: null, ticked: null, set: null })) });
    expect([box().disabled, date().disabled, button().disabled]).toEqual([true, true, true]);
    expect(message()).toHaveTextContent(w.refusal[unavailable]);
  });

  it('both ways the same, and a leave type with an earned figure, a legal minimum, a frozen balance and no earlier table', async () => {
    const earned = comparison().ticked!.map((row) => ({ ...row, byToday: 13.5, legalMinimumUsed: true }));
    await open({ ask: async () => ok(comparison({ ticked: earned, frozen: ['Birthday Leave'], notSplit: ['Study Leave'] })) });
    expect(way('ticked')).toHaveTextContent('Given by 01-Dec-2026: 13.50.');
    expect(screen.getByTestId('benefit-effective-notes')).toHaveTextContent('The legal minimum is used for Annual Leave. The earlier grade has no table for Study Leave, so it stays as today. Frozen for leave encashment, so not changed: Birthday Leave.');
  });

  it('two grades with the same days: ticking is allowed and the message says it makes no difference', async () => {
    const same = [{ leaveTypeId: 'annual', leaveType: 'Annual Leave', days: 14 }];
    await open({ ask: async () => ok(comparison({ notTicked: [], ticked: [], same, set: { changes: [], belowZero: false, notGivenYet: false, fingerprint: 'fp-same' } })) });
    await click(box());
    expect(message()).toHaveTextContent(`${w.noDifference} ${w.noBalanceChange}`);
    expect(way('ticked')).toHaveTextContent('Annual Leave14.00 days');
    // The boxes list the leave type themselves, and there is no reason to give.
    expect(screen.getByTestId('benefit-effective-notes').textContent!.trim()).toBe(w.changeTables);
    type('Fictional letter');
    expect(button()).toBeEnabled();
  });

  it('nothing differs because the earlier grade has no table: the card says so, whether the box is ticked or not', async () => {
    const same = [{ leaveTypeId: 'annual', leaveType: 'Annual Leave', days: 14 }, { leaveTypeId: 'birthday', leaveType: 'Birthday Leave', days: 1 }];
    const set = { changes: [], belowZero: false, notGivenYet: false, fingerprint: 'fp-same' };
    await open({ ask: async () => ok(comparison({ notTicked: [], ticked: [], same, notSplit: ['Annual Leave'], frozen: ['Birthday Leave'], set })) });
    const said = `The earlier grade has no table for Annual Leave, so it stays as today. Frozen for leave encashment, so not changed: Birthday Leave. ${w.changeTables}`;
    expect(screen.getByTestId('benefit-effective-notes').textContent).toBe(said);
    await click(box());
    expect(screen.getByTestId('benefit-effective-notes').textContent).toBe(said);
    expect(message()).toHaveTextContent(`${w.noDifference} ${w.noBalanceChange}`);
  });

  it('a date that cannot be saved has no comparison, so no reason is given for one', async () => {
    await open({ ask: async () => ok({ ...wrongDate('dateTooLate', '2028-01-01'), notSplit: ['Annual Leave'] }) });
    expect(screen.getByTestId('benefit-effective-notes').textContent!.trim()).toBe(w.changeTables);
  });
});

describe('a save that is not simply saved', () => {
  const ticked = async (p: Parameters<typeof open>[0]) => { const calls = await open(p); await click(box()); type('Fictional letter'); return calls; };

  it('refused because the figures changed: the new ones are shown, what HR entered stays, and the next save sends the new fingerprint', async () => {
    const fresh = comparison({ set: { ...comparison().set!, changes: [{ ...comparison().set!.changes[0], before: 11, after: 8 }], fingerprint: 'fp-new' } });
    const answers: LeaveBenefitDateSaveAnswer[] = [{ status: 'refused', message: w.refusal.previewChanged, preview: fresh }, { status: 'saved', message: 'Saved.' }];
    const { save } = await ticked({ save: async () => answers.shift()! });
    await click(button());
    expect(message()).toHaveTextContent(w.refusal.previewChanged);
    expect([box().checked, reason().value, date().value]).toEqual([true, 'Fictional letter', '2026-10-01']);
    expect(edge.redraw).not.toHaveBeenCalled();
    await click(button());
    expect(save.mock.calls.map(([input]) => input.fingerprint)).toEqual(['fp-set', 'fp-new']);
    expect(edge.success).toHaveBeenCalledTimes(1);
  });

  it('a balance below zero must be confirmed', async () => {
    const below = comparison({ set: { ...comparison().set!, changes: [{ ...comparison().set!.changes[0], before: 1, after: -2 }], belowZero: true } });
    const { save } = await ticked({ ask: async () => ok(below) });
    expect(message()).toHaveTextContent('1.00 now, -2.00 after.');
    const confirm = () => screen.getByRole<HTMLInputElement>('checkbox', { name: w.belowZeroConfirm });
    expect([confirm().disabled, button().disabled]).toEqual([false, true]);
    // Under the message and not in the part of it that scrolls.
    expect(message().contains(confirm())).toBe(false);
    await click(confirm());
    expect(button()).toBeEnabled();
    // Another choice asks again.
    await click(box());
    await click(box());
    expect(button()).toBeDisabled();
    await click(confirm());
    await click(button());
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ confirmBelowZero: true }));
  });

  it('no answer in time, or a lost connection: it says so, and does not offer to save it again', async () => {
    await ticked({ save: () => new Promise(() => undefined), confirmWithinMs: 5 });
    await click(button());
    await waitFor(() => expect(message()).toHaveTextContent(w.uncertain));
    expect(button()).toBeDisabled();
    expect(edge.redraw).not.toHaveBeenCalled();
  });

  it('a lost connection says the same', async () => {
    await ticked({ save: async () => { throw new Error('network'); } });
    await click(button());
    expect(message()).toHaveTextContent(w.uncertain);
    expect(button()).toBeDisabled();
  });

  it('pressing Save twice sends it once', async () => {
    const { save } = await ticked({ save: () => new Promise(() => undefined) });
    const form = button().closest('form')!;
    await act(async () => { fireEvent.submit(form); fireEvent.submit(form); });
    await act(async () => { fireEvent.submit(form); });
    expect(save).toHaveBeenCalledTimes(1);
    expect([box().disabled, date().disabled, reason().disabled]).toEqual([true, true, true]);
  });
});

describe('an administrator who may view but not maintain', () => {
  it('sees the grade, the date and the box, all off, no comparison, and View history', async () => {
    const { ask, history } = await open({ canEdit: false, inUse: '2026-10-01' });
    expect(ask).not.toHaveBeenCalled();
    expect([box().checked, box().disabled, date().value, date().disabled]).toEqual([true, true, '2026-10-01', true]);
    expect(screen.getByTestId('benefit-effective-view-only')).toHaveTextContent(w.viewOnly);
    expect(screen.queryByRole('button', { name: w.save })).toBeNull();
    expect(screen.queryByTestId('benefit-effective-ticked')).toBeNull();
    await click(screen.getByTestId('benefit-effective-view-history'));
    expect(history).toHaveBeenCalledExactlyOnceWith('emp-fictional');
  });
});

describe('View history', () => {
  const answer = history;

  it('is read when it is opened, and shows every date and the periods the card used to show', async () => {
    const { history } = await open({ history: async () => answer });
    expect(history).not.toHaveBeenCalled();
    await click(screen.getByTestId('benefit-effective-view-history'));
    const panel = await screen.findByTestId('benefit-effective-history');
    const dates = within(panel).getAllByTestId(/^benefit-effective-date-/);
    expect(dates.map((row) => row.dataset.testid)).toEqual(['benefit-effective-date-two', 'benefit-effective-date-one']);
    expect(dates[0]).toHaveTextContent(/01-Oct-2026.*JG1 to JG2.*Fictional Admin.*Reason: Fictional letter.*In use now/);
    expect(dates[1]).toHaveTextContent(/01-Sep-2026.*Changed to another date/);
    expect(within(panel).getByTestId('benefit-effective-row-2026-07-01')).toHaveTextContent('Annual Leave: Fictional JG2 Standard');
    expect(within(panel).getByTestId('benefit-effective-row-2025-01-01')).toHaveTextContent(/01-Jan-2025.*30-Jun-2026.*JG1.*Not recorded/);
  });

  it('a date in use that has not arrived is waiting for its date', async () => {
    if (answer.status !== 'ok') throw new Error('no history');
    const waiting: LeaveBenefitDateHistoryAnswer = { ...answer, dates: answer.dates.map((row, i) => ({ ...row, toCome: i === 0 })) };
    await open({ history: async () => waiting });
    await click(screen.getByTestId('benefit-effective-view-history'));
    const row = await screen.findByTestId('benefit-effective-date-two');
    expect(row).toHaveTextContent(w.history.toCome);
    expect(row).not.toHaveTextContent(w.history.inUse);
  });

  it('says when it could not be read, and reads again when asked', async () => {
    let fail = true;
    await open({ history: async () => (fail ? { status: 'refused', message: 'Fictional refusal.' } : answer) });
    await click(screen.getByTestId('benefit-effective-view-history'));
    expect(await screen.findByText('Fictional refusal.')).toBeVisible();
    fail = false;
    await click(screen.getByRole('button', { name: w.tryAgain }));
    expect(await screen.findByTestId('benefit-effective-history')).toBeVisible();
  });
});
