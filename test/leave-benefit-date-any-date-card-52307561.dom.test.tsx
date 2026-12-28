/**
 * 52307561 — the Benefit Effective card with any date, for every current employee, as HR uses it: the date is greyed out until
 * the box is ticked, unticking puts back what was there, the card names the date that is in use, and it says why a date changes
 * nothing. The server actions are stand-ins; their rules are pinned against a real database in the other 52307561 tests. Where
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

async function open(ask: Ask, p: { save?: Save; history?: () => Promise<LeaveBenefitDateHistoryAnswer>; inUse?: string | null } = {}) {
  const calls = { ask: vi.fn(ask), save: vi.fn<Save>(p.save ?? (async () => ({ status: 'saved', message: 'Saved.' }))) };
  await act(async () => {
    render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">
        <LeaveBenefitDateCard employmentId="emp-fictional" gradeName="JG2" inUse={p.inUse ?? null} canEdit movementHref="/movement" tablesHref="/tables"
          preview={calls.ask} save={calls.save} history={p.history ?? (async () => history)} askAfterMs={0} />
      </NextIntlClientProvider>,
    );
  });
  return calls;
}
const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: w.follow });
const date = () => document.querySelector<HTMLInputElement>('input[type="date"]')!;
const hint = () => document.getElementById(date().getAttribute('aria-describedby')!)!;
const message = () => screen.getByTestId('benefit-effective-message');
const way = (which: 'not-ticked' | 'ticked') => screen.getByTestId(`benefit-effective-${which}`);
const references = () => screen.getAllByTestId('benefit-effective-reference').map((line) => line.textContent);
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const changeDate = async (value: string) => {
  fireEvent.change(date(), { target: { value } });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
};

describe('the date and the box', () => {
  it('the date is greyed out until the box is ticked, and the line under it says so', async () => {
    const { ask } = await open(async () => ok(comparison()));
    expect([box().disabled, date().disabled, date().value]).toEqual([false, true, '2026-10-01']);
    expect(hint()).toHaveTextContent(w.dateHint.tick);
    expect(hint()).not.toHaveAttribute('aria-hidden');
    await click(box());
    expect([date().disabled, date().value]).toEqual([false, '2026-10-01']);
    expect(hint()).toHaveTextContent(w.dateHint.any);
    expect([date().min, date().max]).toEqual(['', '']);
    expect(ask).toHaveBeenCalledTimes(1);
    await click(box());
    expect(date()).toBeDisabled();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('unticking a date that was not saved puts the default back, with its comparison', async () => {
    const { ask, save } = await open(async (input) => ok(input.benefitOn ? beforeJoining({ benefitOn: input.benefitOn }) : comparison()));
    await click(box());
    await changeDate('2015-01-01');
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Jan-2015');
    await click(box());
    expect([date().value, date().disabled]).toEqual(['2026-10-01', true]);
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Oct-2026');
    expect(message()).toHaveTextContent(w.notUsed);
    // Ticked again it starts from the default, and what was typed before is gone.
    await click(box());
    expect(date().value).toBe('2026-10-01');
    expect(ask.mock.calls.map(([input]) => input.benefitOn)).toEqual([undefined, '2015-01-01', undefined]);
    expect(save).not.toHaveBeenCalled();
  });

  it('unticking while the comparison of a new date is still on its way shows the default\'s, and never the late one', async () => {
    let late: (answer: LeaveBenefitDatePreviewAnswer) => void = () => undefined;
    await open((input) => (input.benefitOn ? new Promise((resolve) => { late = resolve; }) : Promise.resolve(ok(comparison()))));
    await click(box());
    await changeDate('2015-01-01');
    expect(message()).toHaveTextContent(w.working);
    await click(box());
    expect([date().value, message().textContent]).toEqual(['2026-10-01', w.notUsed]);
    await act(async () => { late(ok(beforeJoining())); });
    expect(way('ticked')).toHaveTextContent('Ticked, from 01-Oct-2026');
  });

  it('with a date in use, unticking puts back the date in use and not the default', async () => {
    const { save } = await open(async (input) => ok(inUseNow(input.benefitOn && input.benefitOn !== '2026-10-01' ? { benefitOn: input.benefitOn, set: comparison().set } : { defaultOn: '2026-07-01' })), { inUse: '2026-10-01' });
    expect([box().checked, date().disabled, date().value]).toEqual([true, false, '2026-10-01']);
    await changeDate('2026-04-01');
    expect(date().value).toBe('2026-04-01');
    await click(box());
    expect([date().value, date().disabled]).toEqual(['2026-10-01', true]);
    // What is saved now is taking the date in use away.
    fireEvent.change(screen.getByLabelText(w.reasonLabel), { target: { value: 'Fictional letter' } });
    await click(screen.getByRole('button', { name: w.save }));
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ticked: false, benefitOn: '2026-10-01', fingerprint: 'fp-clear' }));
  });

  it.each(['0001-01-01', '2015-01-01', '9999-12-31'])('%s is sent as it was typed, and saved', async (value) => {
    const { ask, save } = await open(async (input) => ok(input.benefitOn ? beforeJoining({ benefitOn: input.benefitOn }) : comparison()));
    await click(box());
    await changeDate(value);
    expect(ask).toHaveBeenLastCalledWith({ employmentId: 'emp-fictional', benefitOn: value });
    fireEvent.change(screen.getByLabelText(w.reasonLabel), { target: { value: 'Fictional letter' } });
    await click(screen.getByRole('button', { name: w.save }));
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ticked: true, benefitOn: value, fingerprint: 'fp-no-change' }));
  });
});

describe('the approved pictures', () => {
  it('a date before she joined: both boxes name their date, the one table and the balance, and the message says why', async () => {
    await open(async () => ok(beforeJoining()));
    await click(box());
    expect(references()).toEqual(['Follows the latest Job Grade, JG2 since 01-Jul-2026, for the whole leave year.', 'Follows the date entered, 01-Jan-2015.']);
    for (const which of ['not-ticked', 'ticked'] as const) {
      expect(way(which)).toHaveTextContent('Annual Leave18.00 daysJG2 table, 18 days, for the whole year.Balance left11.00');
    }
    expect(message().textContent).toBe('No difference: the date is on or before the first day of this leave year, so the JG2 table already counts for the whole year. No days are given for earlier years. Years of service still count from the Group Join Date, 01-Mar-2022.');
    expect(screen.queryByTestId('benefit-effective-to-come')).toBeNull();
  });

  it('one Job Grade since joining: the box can be ticked, the leave types are listed, and the reason is said before that', async () => {
    await open(async () => ok(oneGrade()));
    expect([box().disabled, date().disabled, date().value]).toEqual([false, true, '2024-01-15']);
    expect(references()).toEqual(['Follows the Group Join Date, 15-Jan-2024. One Job Grade since joining.', 'Follows the date entered, 15-Jan-2024.']);
    expect(within(way('not-ticked')).getAllByRole('listitem').slice(0, 3).map((row) => row.textContent)).toEqual(['Annual Leave14.00 days', 'Hospitalisation Leave60.00 days', 'Marriage Leave3.00 days']);
    expect(message().textContent).toBe('The box is not ticked, so the default is used. This employee has had one Job Grade, so the same table applies whatever is entered.');
    await click(box());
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
  ])('not ticked, %s', async (reference, over, said) => {
    await open(async () => ok(comparison({ reference, ...over })));
    expect(references()).toEqual([said, 'Follows the date entered, 01-Oct-2026.']);
  });

  it.each<[LeaveBenefitDateNoDifference, string, string]>([
    ['noGrade', `${w.notUsed} ${w.why.noGrade}`, `${w.why.noGrade} ${w.noBalanceChange}`],
    ['oneGrade', `${w.notUsed} ${w.why.oneGrade}`, `${w.why.oneGrade} ${w.noBalanceChange}`],
    ['earlierGradeNotRecorded', `${w.notUsed} ${w.why.earlierGradeNotRecorded}`, `${w.why.earlierGradeNotRecorded} ${w.noBalanceChange}`],
    ['beforeJoining', w.notUsed, 'No difference: the date is on or before the Group Join Date, 01-Jan-2025, so the JG2 table already counts from the first day. Years of service still count from the Group Join Date.'],
    ['sameDays', w.notUsed, `${w.noDifference} ${w.noBalanceChange}`],
  ])('a date that changes nothing, %s: without a tick and with one', async (why, unticked, ticked) => {
    await open(async () => ok(noChange(why)));
    expect(message().textContent).toBe(unticked);
    await click(box());
    expect(message().textContent).toBe(ticked);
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
  });

  it('every language has every line, with the same values in it', () => {
    const lines = (messages: typeof en) => {
      const { dateHint, reference, why, scroll } = messages.people.detail.benefitEffective;
      return Object.entries({ dateHint, reference, why, scroll }).flatMap(([group, texts]) => Object.entries(texts).map(([key, text]) => [`${group}.${key}`, text] as const));
    };
    const values = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    const english = lines(en);
    expect(english.length).toBe(15);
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
      const boxes = [...document.querySelectorAll<HTMLElement>('.report-scroll')];
      expect(boxes).toHaveLength(4);
      expect(boxes.flatMap((el) => [el.getAttribute('role'), el.getAttribute('tabindex'), el.getAttribute('aria-label')])).toEqual(Array(12).fill(null));
      expect([...document.querySelectorAll<HTMLElement>('[data-scroll-bar]')].every((bar) => bar.hidden)).toBe(true);
    });
  });
});
