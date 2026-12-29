/**
 * 52307561 — the Benefit Effective card with any date, for every current employee, as HR uses it: the date is empty and greyed
 * out until the box is ticked, and nothing is filled in for HR then either (revision 2); unticking leaves nothing of a date that
 * was not saved; the card names the date that is in use, and it says why a date changes nothing. The server actions are stand-ins; their rules are pinned against a real database in the other 52307561 tests. Where
 * the fields sit, and the scroll bars, are measured in test/leave-benefit-date-any-date-card-52307561.browser.test.tsx.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveBenefitDateCard } from '../app/admin/personnel/[employmentId]/leave-benefit-date-card';
import type { LeaveBenefitDateHistoryAnswer, LeaveBenefitDatePreviewAnswer } from '../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import type { LeaveBenefitDateNoDifference, LeaveBenefitDatePreview, LeaveBenefitDateReference } from '../lib/leave-benefit-date';
import { beforeJoining, comparison, history, inUseNow, noChange, oneGrade } from './helpers/leave-benefit-date-preview';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/admin/personnel/emp-fictional', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/action-navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/action-navigation')>()), redrawPageKeepingFrame: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const w = en.people.detail.benefitEffective;
type Ask = (input: { employmentId: string; benefitOn?: string }) => Promise<LeaveBenefitDatePreviewAnswer>;
type Save = Parameters<typeof LeaveBenefitDateCard>[0]['save'];
const ok = (preview: LeaveBenefitDatePreview): LeaveBenefitDatePreviewAnswer => ({ status: 'ok', preview });

async function open(ask: Ask, p: { save?: Save; history?: () => Promise<LeaveBenefitDateHistoryAnswer>; inUse?: string | null; gradeStartedOn?: string } = {}) {
  const calls = { ask: vi.fn(ask), save: vi.fn<Save>(p.save ?? (async () => ({ status: 'saved', message: 'Saved.' }))) };
  await act(async () => {
    render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">
        <LeaveBenefitDateCard employmentId="emp-fictional" gradeName="JG2" gradeStartedOn={p.gradeStartedOn ?? '2026-07-01'} inUse={p.inUse ?? null} unavailable={null} canEdit movementHref="/movement" tablesHref="/tables"
          preview={calls.ask} save={calls.save} history={p.history ?? (async () => history)} askAfterMs={0} />
      </NextIntlClientProvider>,
    );
  });
  return calls;
}
const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: w.follow });
const date = () => document.querySelector<HTMLInputElement>('input[type="date"]')!;
const hint = () => screen.getByTestId('benefit-effective-date-hint');
const message = () => screen.getByTestId('benefit-effective-message');
const way = (which: 'not-ticked' | 'ticked') => screen.getByTestId(`benefit-effective-${which}`);
const references = () => screen.getAllByTestId('benefit-effective-reference').map((line) => line.textContent);
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const changeDate = async (value: string) => {
  fireEvent.change(date(), { target: { value } });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
};
/** What HR does for a new date: tick the box, then enter it. */
const tickAndEnter = async (value: string) => { await click(box()); await changeDate(value); };
/** Without a tick and without a date in use there is no comparison, no message, no reason and no Save. */
const nothingBelow = () => expect([
  screen.queryByTestId('benefit-effective-ticked'), screen.queryByTestId('benefit-effective-enter-date'), screen.queryByTestId('benefit-effective-area'),
  screen.queryByLabelText(w.reasonLabel), screen.queryByRole('button', { name: w.save }),
]).toEqual([null, null, null, null, null]);

describe('the date and the box', () => {
  it('the date is empty and greyed out until the box is ticked, and the line under it says so; ticking fills nothing in', async () => {
    const { ask } = await open(async () => ok(comparison()));
    expect([box().disabled, date().disabled, date().value]).toEqual([false, true, '']);
    expect(hint()).toHaveTextContent(w.dateHint.tick);
    expect(hint()).not.toHaveAttribute('aria-hidden');
    expect(date()).toHaveAttribute('aria-describedby', hint().id);
    await click(box());
    // Not even the start of the Job Grade, which the card names beside it.
    expect(screen.getByText(/Since 01-Jul-2026/)).toBeVisible();
    expect([date().disabled, date().value]).toEqual([false, '']);
    // The line keeps its place and is read to nobody.
    expect(hint()).toHaveAttribute('aria-hidden', 'true');
    expect(hint()).toHaveClass('invisible');
    expect(date()).not.toHaveAttribute('aria-describedby');
    expect([date().min, date().max]).toEqual(['', '']);
    await click(box());
    expect([date().disabled, date().value]).toEqual([true, '']);
    expect(ask).not.toHaveBeenCalled();
  });

  it('unticking a date that was not saved leaves nothing of it, and ticking again starts empty', async () => {
    const { ask, save } = await open(async (input) => ok(beforeJoining({ benefitOn: input.benefitOn })));
    await tickAndEnter('2015-01-01');
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Jan-2015');
    await click(box());
    expect([date().value, date().disabled]).toEqual(['', true]);
    nothingBelow();
    // Ticked again it starts empty, and what was typed before is gone.
    await click(box());
    expect(date().value).toBe('');
    expect(screen.getByTestId('benefit-effective-enter-date')).toHaveTextContent(w.enterDate);
    expect(ask.mock.calls.map(([input]) => input.benefitOn)).toEqual(['2015-01-01']);
    expect(save).not.toHaveBeenCalled();
  });

  it('unticking while the comparison of a new date is still on its way: the late answer is never shown', async () => {
    let late: (answer: LeaveBenefitDatePreviewAnswer) => void = () => undefined;
    await open(() => new Promise((resolve) => { late = resolve; }));
    await tickAndEnter('2015-01-01');
    expect(message()).toHaveTextContent(w.working);
    await click(box());
    nothingBelow();
    await act(async () => { late(ok(beforeJoining())); });
    nothingBelow();
    // Nor does it come back with the next tick.
    await click(box());
    expect([date().value, screen.queryByTestId('benefit-effective-ticked')]).toEqual(['', null]);
  });

  it('the same with a date in use: the line is about that date, and never about the late one', async () => {
    let late: (answer: LeaveBenefitDatePreviewAnswer) => void = () => undefined;
    await open((input) => (input.benefitOn ? new Promise((resolve) => { late = resolve; }) : Promise.resolve(ok(inUseNow()))), { inUse: '2026-10-01' });
    await changeDate('2015-01-01');
    expect(message()).toHaveTextContent(w.working);
    await click(box());
    const said = 'Save returns leave to the normal rule. Annual Leave for 2026 goes from 15.00 to 18.00 days. Balance left goes from 9.00 to 12.00.';
    expect(message().textContent).toBe(said);
    const [annual] = comparison().ticked!;
    await act(async () => { late(ok(inUseNow({ benefitOn: '2015-01-01', ticked: [{ ...annual, days: 18 }], set: comparison().set }))); });
    expect(message().textContent).toBe(said);
  });

  it('with a date in use, unticking empties the date, and what is saved is taking the date in use away', async () => {
    const { ask, save } = await open(async (input) => ok(inUseNow(input.benefitOn && input.benefitOn !== '2026-10-01' ? { benefitOn: input.benefitOn, set: comparison().set } : {})), { inUse: '2026-10-01' });
    expect([box().checked, date().disabled, date().value]).toEqual([true, false, '2026-10-01']);
    await changeDate('2026-04-01');
    expect(date().value).toBe('2026-04-01');
    await click(box());
    expect([date().value, date().disabled]).toEqual(['', true]);
    // Ticking again brings the date in use back, and not the one that was typed.
    await click(box());
    expect([date().value, date().disabled]).toEqual(['2026-10-01', false]);
    await click(box());
    fireEvent.change(screen.getByLabelText(w.reasonLabel), { target: { value: 'Fictional letter' } });
    await click(screen.getByRole('button', { name: w.save }));
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ticked: false, fingerprint: 'fp-clear' }));
    expect(ask.mock.calls.map(([input]) => input.benefitOn)).toEqual([undefined, '2026-04-01', undefined]);
    nothingBelow();
  });

  it.each(['0001-01-01', '2015-01-01', '9999-12-31'])('%s is sent as it was typed, and saved', async (value) => {
    const { ask, save } = await open(async (input) => ok(beforeJoining({ benefitOn: input.benefitOn })));
    await tickAndEnter(value);
    expect(ask).toHaveBeenLastCalledWith({ employmentId: 'emp-fictional', benefitOn: value });
    fireEvent.change(screen.getByLabelText(w.reasonLabel), { target: { value: 'Fictional letter' } });
    await click(screen.getByRole('button', { name: w.save }));
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ticked: true, benefitOn: value, fingerprint: 'fp-no-change' }));
  });
});

describe('the approved pictures', () => {
  it('a date before she joined: both boxes name their date, the one table and the balance, and the message says why', async () => {
    await open(async () => ok(beforeJoining()));
    await tickAndEnter('2015-01-01');
    expect(references()).toEqual(['Follows the latest Job Grade, JG2 since 01-Jul-2026, for the whole leave year.', 'Follows the date entered, 01-Jan-2015.']);
    for (const which of ['not-ticked', 'ticked'] as const) {
      expect(way(which)).toHaveTextContent('Annual Leave18.00 daysJG2 table, 18 days, for the whole year.Balance left11.00');
    }
    expect(message().textContent).toBe('No difference: the date is on or before the first day of this leave year, so the JG2 table already counts for the whole year. No days are given for earlier years. Years of service still count from the Group Join Date, 01-Mar-2022.');
    expect(screen.queryByTestId('benefit-effective-to-come')).toBeNull();
  });

  it('one Job Grade since joining: the box can be ticked, the leave types are listed, and the reason is said', async () => {
    await open(async () => ok(oneGrade()), { gradeStartedOn: '2024-01-15' });
    expect([box().disabled, date().disabled, date().value]).toEqual([false, true, '']);
    expect(screen.getByText(/Since 15-Jan-2024/)).toBeVisible();
    nothingBelow();
    await tickAndEnter('2024-01-15');
    expect(references()).toEqual(['Follows the Group Join Date, 15-Jan-2024. One Job Grade since joining.', 'Follows the date entered, 15-Jan-2024.']);
    expect(within(way('not-ticked')).getAllByRole('listitem').slice(0, 3).map((row) => row.textContent)).toEqual(['Annual Leave14.00 days', 'Hospitalisation Leave60.00 days', 'Marriage Leave3.00 days']);
    expect(date()).toBeEnabled();
    expect(message().textContent).toBe('This employee has had one Job Grade, so the same table applies whatever is entered. Saving changes no balance today.');
  });
});

describe('what the card says', () => {
  it.each<[LeaveBenefitDateReference, Partial<LeaveBenefitDatePreview>, string]>([
    ['noGrade', { gradeName: null, gradeStartedOn: null }, 'Follows the Group Join Date, 01-Jan-2025. No Job Grade.'],
    ['oneGrade', { gradeStartedOn: '2025-01-01' }, 'Follows the Group Join Date, 01-Jan-2025. One Job Grade since joining.'],
    ['latestGrade', {}, 'Follows the latest Job Grade, JG2 since 01-Jul-2026, for the whole leave year.'],
    ['latestGradeUndated', { gradeStartedOn: null }, 'Follows the latest Job Grade, JG2, for the whole leave year. Its start date is not recorded.'],
  ])('the box "Not ticked", %s', async (reference, over, said) => {
    await open(async () => ok(comparison({ reference, ...over })));
    await tickAndEnter('2026-10-01');
    expect(references()).toEqual([said, 'Follows the date entered, 01-Oct-2026.']);
  });

  it.each<[LeaveBenefitDateNoDifference, string]>([
    ['noGrade', `${w.why.noGrade} ${w.noBalanceChange}`],
    ['oneGrade', `${w.why.oneGrade} ${w.noBalanceChange}`],
    ['earlierGradeNotRecorded', `${w.why.earlierGradeNotRecorded} ${w.noBalanceChange}`],
    ['beforeJoining', 'No difference: the date is on or before the Group Join Date, 01-Jan-2025, so the JG2 table already counts from the first day. Years of service still count from the Group Join Date.'],
    ['sameDays', `${w.noDifference} ${w.noBalanceChange}`],
  ])('a date that changes nothing, %s', async (why, said) => {
    await open(async () => ok(noChange(why)));
    nothingBelow();
    await tickAndEnter('2026-10-01');
    expect(message().textContent).toBe(said);
    fireEvent.change(screen.getByLabelText(w.reasonLabel), { target: { value: 'Fictional letter' } });
    expect(screen.getByRole('button', { name: w.save })).toBeEnabled();
  });

  it('saved, and it changes nothing: in use, with the reason, also for a date years ahead', async () => {
    await open(async () => ok(oneGrade({ inUse: '2030-01-01', benefitOn: '2030-01-01', set: null, clear: { changes: [], belowZero: false, notGivenYet: false, fingerprint: 'fp-clear' } })), { inUse: '2030-01-01' });
    expect(box()).toBeChecked();
    expect(message()).toHaveTextContent(w.inUse);
    expect(message()).toHaveTextContent(w.why.oneGrade);
    // No table is waiting for its day, so nothing says that one is.
    expect(screen.queryByTestId('benefit-effective-to-come')).toBeNull();
    expect(screen.getByTestId('benefit-effective-card')).not.toHaveTextContent('applies automatically');
    // Taking it away changes nothing either, and it can be saved.
    await click(box());
    expect(message().textContent).toBe(`${w.clearing.start} ${w.noBalanceChange}`);
  });

  it('every language has every line, with the same values in it', () => {
    const lines = (messages: typeof en) => {
      const { enterDate, dateHint, reference, why, scroll, clearing } = messages.people.detail.benefitEffective;
      return Object.entries({ prompt: { enterDate }, dateHint, reference, why, scroll, clearing }).flatMap(([group, texts]) => Object.entries(texts).map(([key, text]) => [`${group}.${key}`, text] as const));
    };
    const values = (text: string) => [...text.matchAll(/\{\w+\}|<\/?n>/g)].map((match) => match[0]).sort();
    const english = lines(en);
    expect(english.length).toBe(20);
    for (const [locale, messages] of Object.entries({ ms, ta, th, vi: vi_, zh })) {
      const theirs = lines(messages as unknown as typeof en);
      expect(theirs.map(([key, text]) => [key, values(text)]), locale).toEqual(english.map(([key, text]) => [key, values(text)]));
      expect(theirs.filter(([, text], i) => !text.trim() || text === english[i][1]), locale).toEqual([]);
    }
  });
});

describe('View history', () => {
  it('a date that kept no earlier Job Grade names the one it was set in, or that there was none', async () => {
    if (history.status !== 'ok') throw new Error('no history');
    const [two, one] = history.dates;
    const dates = [{ ...two, keptGradeId: null, keptGradeName: null }, { ...one, keptGradeId: null, keptGradeName: null, gradeId: null, gradeName: null }];
    await open(async () => ok(comparison()), { history: async () => ({ ...history, dates }) });
    await click(screen.getByTestId('benefit-effective-view-history'));
    const cell = async (id: string) => (await screen.findByTestId(`benefit-effective-date-${id}`)).children[1].textContent;
    expect([await cell('two'), await cell('one')]).toEqual(['JG2', en.people.detail.gradeNone]);
  });
});

describe('the parts that scroll', () => {
  /** jsdom lays nothing out, so the sizes are given: every box is 100 high and its content `tall`. */
  const sized = async (tall: number, work: () => Promise<void>) => {
    const spies = [vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100), vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(tall)];
    try { await work(); } finally { cleanup(); for (const spy of spies) spy.mockRestore(); }
  };
  it('are named stops of the keyboard while there is more to see', async () => {
    await sized(300, async () => {
      await open(async () => ok(comparison()));
      await tickAndEnter('2026-10-01');
      const regions = screen.getAllByRole('region').filter((el) => el.classList.contains('report-scroll'));
      expect(regions.map((el) => [el.getAttribute('aria-label'), el.tabIndex])).toEqual([
        ['Not ticked: leave days', 0], ['Ticked, from 01-Oct-2026: leave days', 0], [w.scroll.notes, 0], [w.scroll.message, 0],
      ]);
      expect([...document.querySelectorAll<HTMLElement>('[data-scroll-bar="down"]')].map((bar) => bar.hidden)).toEqual([false, false, false, false]);
    });
  });
  it('are no stop at all while everything is in sight', async () => {
    await sized(100, async () => {
      await open(async () => ok(comparison()));
      await tickAndEnter('2026-10-01');
      const boxes = [...document.querySelectorAll<HTMLElement>('.report-scroll')];
      expect(boxes).toHaveLength(4);
      expect(boxes.flatMap((el) => [el.getAttribute('role'), el.getAttribute('tabindex'), el.getAttribute('aria-label')])).toEqual(Array(12).fill(null));
      expect([...document.querySelectorAll<HTMLElement>('[data-scroll-bar]')].every((bar) => bar.hidden)).toBe(true);
    });
  });
});
