/**
 * 7ee0135e revision 3, stage 1 — "The card holds still", measured in a real engine (jsdom computes no layout), on a desktop and on
 * a 375 px phone, in six languages: ticking, unticking, entering, changing and clearing the date, a comparison that is slow, late
 * or fails, a refused save, a balance below zero and a saved date move the Job Grade, the date and the box by no half pixel; and as
 * long as the box stays ticked, or stays not ticked, nothing under them moves either (52307561 revision 2). On the phone
 * nothing runs over the edge of the card, and the line HR must tick before a balance goes below zero is always whole and in sight.
 * What the card says and sends is test/leave-benefit-date-card-7ee0135e.dom.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/personnel/emp-fictional',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ActionFeedbackProvider } from '../components/action-feedback';
import { LeaveBenefitDateCard } from '../app/admin/personnel/[employmentId]/leave-benefit-date-card';
import type { LeaveBenefitDatePreviewAnswer, LeaveBenefitDateSaveAnswer } from '../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { LeaveBenefitDatePreview } from '../lib/leave-benefit-date';
import { boxPlaces, cardPlaces, fixedPlaces } from './helpers/leave-benefit-date-places';
import { comparison, history, inUseNow, nextYearDate, noChange, noDate, toCome, toComeInUse } from './helpers/leave-benefit-date-preview';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const CASES = (Object.keys(RAW) as Locale[]).flatMap((locale) => ([375, 1360] as const).map((width) => [locale, width] as const));

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const box = () => document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!;
const date = () => document.querySelector<HTMLInputElement>('input[name="benefitEffectiveDate"]')!;
const reason = () => document.querySelector<HTMLInputElement>('input[name="leaveBenefitDateReason"]')!;
const tick = () => act(async () => { box().click(); });
const change = (value: string) => act(async () => { fireEvent.change(date(), { target: { value } }); });
const giveReason = () => act(async () => { fireEvent.change(reason(), { target: { value: 'Fictional letter' } }); });
const submit = () => act(async () => { fireEvent.submit(reason().form!); });

/** The card on the page, with answers the test gives by hand. Nothing is asked as it opens, unless a date is in use. */
async function mount(locale: Locale, width: 375 | 1360, inUse: string | null = null) {
  await page.viewport(width, 1100);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const asked: ((answer: LeaveBenefitDatePreviewAnswer) => void)[] = [];
  const saved: ((answer: LeaveBenefitDateSaveAnswer) => void)[] = [];
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <ActionFeedbackProvider><main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1112, padding: width === 375 ? '0 16px' : '0 32px' }}>
        <LeaveBenefitDateCard employmentId="emp-fictional" gradeName="JG2" gradeStartedOn="2026-07-01" inUse={inUse} unavailable={null} canEdit movementHref="/movement" tablesHref="/tables" askAfterMs={0}
          preview={() => new Promise((resolve) => { asked.push(resolve); })} save={() => new Promise((resolve) => { saved.push(resolve); })}
          history={async () => history} />
      </main></ActionFeedbackProvider>
    </NextIntlClientProvider>,
  );
  const answer = (value: LeaveBenefitDatePreviewAnswer, question = asked.length - 1) => act(async () => { asked[question](value); });
  const waitAsked = (count: number) => waitFor(() => expect(asked).toHaveLength(count));
  await waitAsked(inUse ? 1 : 0);
  return {
    answer,
    waitAsked,
    answerSave: (value: LeaveBenefitDateSaveAnswer) => act(async () => { saved.at(-1)!(value); }),
    /** Tick the box, enter the date the preview is for, and answer with it. */
    fill: async (preview: LeaveBenefitDatePreview) => {
      const asks = asked.length + 1;
      await tick();
      await change(preview.benefitOn!);
      await waitAsked(asks);
      await answer({ status: 'ok', preview });
    },
  };
}

const confirmation = () => document.querySelector<HTMLInputElement>('input[name="confirmBelowZero"]')!;

/** The line HR must tick is whole inside the area, under the message, with nothing over it, and room is left to read the message. */
function expectConfirmationInSight(when: string) {
  const label = screen.getByTestId('benefit-effective-below-zero');
  const message = screen.getByTestId('benefit-effective-message').getBoundingClientRect();
  const frame = screen.getByTestId('benefit-effective-area').getBoundingClientRect();
  for (const el of [label, ...label.children]) {
    const r = el.getBoundingClientRect();
    expect(r.width * r.height, when).toBeGreaterThan(0);
    expect([r.top >= frame.top - 0.5, r.bottom <= frame.bottom + 0.5, r.left >= frame.left - 0.5, r.right <= frame.right + 0.5], when).toEqual([true, true, true, true]);
    expect(el.scrollWidth, when).toBeLessThanOrEqual(Math.ceil(r.width));
  }
  expect(message.bottom, when).toBeLessThanOrEqual(label.getBoundingClientRect().top + 0.5);
  // The first line of the message, whole: its edge, its padding and the line.
  expect(message.height, when).toBeGreaterThanOrEqual(1 + 8 + 20);
  confirmation().scrollIntoView({ block: 'center' });
  const tick = confirmation().getBoundingClientRect();
  expect(document.elementFromPoint(tick.left + tick.width / 2, tick.top + tick.height / 2), when).toBe(confirmation());
}

describe('the card holds still', () => {
  it.each(CASES)('%s at %i px', async (locale, width) => {
    const run = await mount(locale, width);
    const [closed, top] = [cardPlaces(), fixedPlaces()];
    expect(Object.keys(top).length).toBeGreaterThan(8);
    await tick();
    const open = cardPlaces();
    expect(Object.keys(open).length).toBeGreaterThan(12);
    let boxes: string[] | null = null;
    const still = (when: string) => {
      expect(fixedPlaces(), when).toEqual(top);
      expect(cardPlaces(), when).toEqual(open);
      const now = boxPlaces();
      if (now) expect(now, when).toEqual(boxes ??= now);
    };
    still('ticked, without a date');
    await tick();
    expect(box().checked).toBe(false);
    expect([fixedPlaces(), cardPlaces()], 'unticked').toEqual([top, closed]);

    await tick();
    await change('2026-10-01');
    still('a date is entered');
    await run.waitAsked(1);
    await run.answer({ status: 'ok', preview: comparison() });
    still('the comparison arrived');
    await giveReason();
    still('a reason');
    await change('');
    expect(screen.queryByTestId('benefit-effective-ticked')).toBeNull();
    still('the date is cleared');

    await change('2026-09-01');
    still('another date');
    await run.waitAsked(2);
    still('a comparison that is slow');
    await run.answer({ status: 'refused', message: 'Fictional reference: the figures could not be read this time.' });
    still('a comparison that failed');
    await change('2026-08-01');
    await run.waitAsked(3);
    await run.answer({ status: 'ok', preview: noDate() });
    still('a date that is refused');
    await change('2026-10-01');
    await run.waitAsked(4);
    // The longest this card says: two balances, one of them below zero, and every note.
    const set = comparison().set!;
    const long = comparison({
      notSplit: ['Study Leave', 'Examination Leave'], frozen: ['Birthday Leave'],
      set: { ...set, belowZero: true, notGivenYet: true, changes: [{ ...set.changes[0], before: 1, after: -2 }, { ...set.changes[0], leaveTypeId: 'care', leaveType: 'Family Care Leave', days: 1 }] },
    });
    await run.answer({ status: 'ok', preview: long });
    still('a balance below zero');
    await act(async () => { confirmation().click(); });
    still('confirmed');
    await submit();
    still('saving');
    await run.answerSave({ status: 'refused', message: RAW[locale].people.detail.benefitEffective.refusal.previewChanged, preview: comparison() });
    still('a save that was refused');
    await submit();
    await run.answerSave({ status: 'saved', message: 'Saved.' });
    await run.waitAsked(5);
    still('saved, and read again');
    await run.answer({ status: 'ok', preview: inUseNow() });
    still('in use');
    await change('2026-09-01');
    await run.waitAsked(6);
    await run.answer({ status: 'ok', preview: comparison({ inUse: '2026-10-01', benefitOn: '2026-09-01', notTicked: [], ticked: [], notSplit: ['Annual Leave', 'Medical Leave'], set: { ...set, changes: [] } }) });
    still('nothing differs, and why');
    expect(screen.getByTestId('benefit-effective-notes').textContent).toContain('Annual Leave, Medical Leave');
  });

  it.each(CASES)('%s at %i px, a date in use that is unticked', async (locale, width) => {
    const run = await mount(locale, width, '2026-10-01');
    const [ticked, top] = [cardPlaces(), fixedPlaces()];
    await run.answer({ status: 'ok', preview: inUseNow() });
    const inUse = (when: string) => expect([fixedPlaces(), cardPlaces()], when).toEqual([top, ticked]);
    inUse('the comparison arrived');
    await tick();
    expect([screen.queryByTestId('benefit-effective-ticked'), screen.queryByTestId('benefit-effective-notes')]).toEqual([null, null]);
    const unticked = cardPlaces();
    const still = (when: string) => expect([fixedPlaces(), cardPlaces()], when).toEqual([top, unticked]);
    still('unticked');
    await tick();
    inUse('ticked again');
    await change('2026-09-01');
    await run.waitAsked(2);
    await tick();
    await run.waitAsked(3);
    still('unticked while a comparison is on its way');
    await run.answer({ status: 'ok', preview: comparison({ inUse: '2026-10-01', benefitOn: '2026-09-01' }) }, 1);
    still('the late answer');
    const clear = inUseNow().clear!;
    await run.answer({ status: 'ok', preview: inUseNow({ clear: { ...clear, belowZero: true, notGivenYet: true, changes: [{ ...clear.changes[0], before: 1, after: -2 }, { ...clear.changes[0], year: 2027, ahead: true }] } }) });
    still('a balance below zero');
    await act(async () => { confirmation().click(); });
    await giveReason();
    await submit();
    still('saving');
    await run.answerSave({ status: 'refused', message: RAW[locale].people.detail.benefitEffective.refusal.previewChanged, preview: inUseNow() });
    still('a save that was refused');
    await submit();
    await run.answerSave({ status: 'saved', message: 'Saved.' });
    expect(fixedPlaces(), 'saved, and nothing below').toEqual(top);
    expect(screen.queryByTestId('benefit-effective-area')).toBeNull();
  });

  it.each(CASES)('%s at %i px, with a date still to come', async (locale, width) => {
    const run = await mount(locale, width);
    const top = fixedPlaces();
    await tick();
    const open = cardPlaces();
    const still = (when: string) => expect([fixedPlaces(), cardPlaces()], when).toEqual([top, open]);

    await change('2026-07-01');
    await run.waitAsked(1);
    await run.answer({ status: 'ok', preview: comparison({ asOf: '2026-08-15', benefitOn: '2026-07-01' }) });
    expect(screen.queryByTestId('benefit-effective-to-come')).toBeNull();
    await change('2026-10-01');
    await run.waitAsked(2);
    still('a slow comparison');
    await run.answer({ status: 'ok', preview: toCome() });
    expect(screen.getByTestId('benefit-effective-to-come')).toBeTruthy();
    still('a date to come');
    await change('2027-04-01');
    await run.waitAsked(3);
    await run.answer({ status: 'ok', preview: nextYearDate() });
    still('a date in the next leave year');
    await change('2028-01-01');
    await run.waitAsked(4);
    await run.answer({ status: 'ok', preview: noChange('earlierGradeNotRecorded', { asOf: '2026-08-15', benefitOn: '2028-01-01' }) });
    still('a date years away');
    await change('2026-10-01');
    await run.waitAsked(5);
    await run.answer({ status: 'ok', preview: toCome() });
    await giveReason();
    await submit();
    still('saving');
    await run.answerSave({ status: 'saved', message: 'Saved.' });
    await run.waitAsked(6);
    await run.answer({ status: 'ok', preview: toComeInUse() });
    still('saved, and waiting for its date');
  });
});

/** Several balances change and more than one goes below zero, with everything else the message can add. */
const severalBelowZero = () => {
  const set = comparison().set!;
  return comparison({
    set: {
      ...set, belowZero: true, notGivenYet: true, changes: [
        { ...set.changes[0], before: 1, after: -2 },
        { ...set.changes[0], leaveTypeId: 'care', leaveType: 'Family Care Leave', before: 0.5, after: -2.5 },
        { ...set.changes[0], leaveTypeId: 'study', leaveType: 'Examination and Study Leave', year: 2027, ahead: true, before: 2, after: -1 },
      ],
    },
  });
};

describe('a balance below zero', () => {
  it.each(CASES)('%s at %i px: the line to tick is always in sight, however long the message is', async (locale, width) => {
    const run = await mount(locale, width);
    expect(document.querySelector('input[name="confirmBelowZero"]')).toBeNull();
    await run.fill(severalBelowZero());
    const save = reason().form!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await giveReason();
    expectConfirmationInSight('as it opens');
    // Only the message scrolls: to its last line, with the line to tick still under it.
    const message = screen.getByTestId('benefit-effective-message');
    expect(message.scrollHeight).toBeGreaterThan(message.clientHeight);
    message.scrollTop = message.scrollHeight;
    expect(message.scrollTop).toBeGreaterThan(0);
    expect(message.lastElementChild!.getBoundingClientRect().bottom).toBeLessThanOrEqual(message.getBoundingClientRect().bottom + 0.5);
    expectConfirmationInSight('scrolled to the end of the message');
    // The heights follow the width of the card, so a window in between, or one with a menu beside the card, hides nothing either.
    if (width === 1360) {
      const main = screen.getByTestId('main');
      const wide = main.style.width;
      for (const inner of [420, 560, 640, 671, 672, 768, 900]) {
        main.style.width = `${inner + 98}px`;
        expect(Math.round(screen.getByTestId('benefit-effective-area').getBoundingClientRect().width)).toBe(inner);
        expectConfirmationInSight(`a card with ${inner} px inside`);
      }
      main.style.width = wide;
    }
    expect(save.disabled).toBe(true);
    await act(async () => { confirmation().click(); });
    expect(save.disabled).toBe(false);
    await submit();
    expect(confirmation().checked).toBe(true);
    expectConfirmationInSight('while it is being saved');
  });
});

describe('it fits', () => {
  it.each(CASES)('%s at %i px: nothing runs over the edge, and every line can be read by scrolling its own box', async (locale, width) => {
    const run = await mount(locale, width);
    // The approved picture's own sentence under the boxes names two leave types.
    const same = [...comparison().same, { leaveTypeId: 'hospital', leaveType: 'Hospitalisation Leave', days: 60 }];
    await run.fill(comparison({ same }));
    const card = screen.getByTestId('benefit-effective-card');
    const edge = card.getBoundingClientRect().right + 0.5;
    expect([...card.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`)).toEqual([]);
    for (const name of ['notes', 'message']) {
      const area = screen.getByTestId(`benefit-effective-${name}`);
      expect(area.scrollWidth, name).toBeLessThanOrEqual(area.clientWidth);
    }
    // The approved example is read without scrolling: its two sentences on both, and its box of figures on a desktop.
    const whole = ['message', 'notes'].map((name) => screen.getByTestId(`benefit-effective-${name}`) as Element);
    if (width === 1360) whole.push(screen.getByTestId('benefit-effective-ticked').lastElementChild!);
    for (const el of whole) expect(el.scrollHeight, el.getAttribute('data-testid') ?? 'ticked').toBeLessThanOrEqual(el.clientHeight + 1);
  });

  it.each(CASES)('%s at %i px, with a date still to come: what applies today is read first, and what is saved is read whole', async (locale, width) => {
    for (const preview of [toCome(), nextYearDate(), toComeInUse()]) {
      cleanup();
      const run = await mount(locale, width, preview.inUse);
      if (preview.inUse) await run.answer({ status: 'ok', preview });
      else await run.fill(preview);
      const card = screen.getByTestId('benefit-effective-card');
      const edge = card.getBoundingClientRect().right + 0.5;
      expect([...card.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`)).toEqual([]);
      const line = screen.getByTestId('benefit-effective-to-come');
      const frame = line.parentElement!;
      expect([frame.scrollTop, line.getBoundingClientRect().top >= frame.getBoundingClientRect().top, line.getBoundingClientRect().bottom <= frame.getBoundingClientRect().bottom]).toEqual([0, true, true]);
      expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth);
      // Annual and Medical Leave, each with what applies until the date and from it: read whole, without scrolling. Tamil on a
      // phone needs two lines more, and scrolls to the last balance.
      if (locale !== 'ta' || width !== 375) expect([frame.scrollHeight, frame.clientHeight], `${preview.benefitOn}`).toEqual([frame.clientHeight, frame.clientHeight]);
      // Every figure can be reached in its own box.
      frame.scrollTop = frame.scrollHeight;
      expect(frame.lastElementChild!.getBoundingClientRect().bottom).toBeLessThanOrEqual(frame.getBoundingClientRect().bottom + 0.5);
      frame.scrollTop = 0;
      // What Save does today and what the day itself brings are read together on a phone too. Tamil scrolls to its last line.
      const said = screen.getByTestId('benefit-effective-message');
      if (locale !== 'ta' && width === 375) expect([said.scrollHeight, said.clientHeight], `the message for ${preview.benefitOn}`).toEqual([said.clientHeight, said.clientHeight]);
    }
    const message = screen.getByTestId('benefit-effective-message');
    if (width === 1360) expect(screen.getByTestId('benefit-effective-area').clientHeight).toBe(80);
    expect([message.scrollHeight, message.clientHeight], 'what is saved').toEqual([message.clientHeight, message.clientHeight]);
  });

  it.each(CASES)('%s at %i px, a date in use that is unticked: its line is read whole, without scrolling', async (locale, width) => {
    const run = await mount(locale, width, '2026-10-01');
    await run.answer({ status: 'ok', preview: inUseNow() });
    await tick();
    const card = screen.getByTestId('benefit-effective-card');
    const edge = card.getBoundingClientRect().right + 0.5;
    expect([...card.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`)).toEqual([]);
    const message = screen.getByTestId('benefit-effective-message');
    expect(message.querySelectorAll('strong')).toHaveLength(4);
    // Tamil is the longest, and may scroll on a phone.
    if (locale !== 'ta' || width !== 375) expect([message.scrollHeight, message.clientHeight]).toEqual([message.clientHeight, message.clientHeight]);
  });

  it.each(Object.keys(RAW) as Locale[])('%s on a desktop: one balance below zero and the line to tick are read together, without scrolling', async (locale) => {
    const run = await mount(locale, 1360);
    const set = comparison().set!;
    await run.fill(comparison({ set: { ...set, belowZero: true, changes: [{ ...set.changes[0], before: 1, after: -2 }] } }));
    const message = screen.getByTestId('benefit-effective-message');
    expect(message.scrollHeight).toBeLessThanOrEqual(message.clientHeight);
    expectConfirmationInSight('one balance');
  });
});

/** The approved pictures, as the real engine draws them: printed once, for whoever reviews the run. */
describe('the pictures', () => {
  const shot = async (name: string, element: HTMLElement) => {
    // A window as tall as what is drawn: the engine cuts off what is outside it.
    await page.viewport(window.innerWidth, Math.ceil(element.getBoundingClientRect().height) + 8);
    window.scrollTo(0, 0);
    const image = await page.screenshot({ element, path: `../.vitest-attachments/7ee0135e-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('BENEFIT_EFFECTIVE_PREVIEW ' + JSON.stringify({ name, png: image.base64 }));
  };
  it.each([375, 1360] as const)('one balance, and several, below zero at %i px', async (width) => {
    const set = comparison().set!;
    const one = comparison({ set: { ...set, belowZero: true, changes: [{ ...set.changes[0], before: 1, after: -2 }] } });
    for (const [name, preview] of [['below-zero', one], ['several-below-zero', severalBelowZero()]] as const) {
      const run = await mount('en', width);
      await run.fill(preview);
      expect(screen.getByTestId('benefit-effective-below-zero').textContent).toBe(en.people.detail.benefitEffective.belowZeroConfirm);
      await shot(`${name}-${width}`, screen.getByTestId('benefit-effective-card'));
      cleanup();
    }
  });
  it.each([375, 1360] as const)('a date still to come: before Save, after it, and in the next leave year, at %i px', async (width) => {
    for (const [name, preview] of [['to-come', toCome()], ['to-come-saved', toComeInUse()], ['to-come-next-year', nextYearDate()]] as const) {
      const run = await mount('en', width, preview.inUse);
      if (preview.inUse) await run.answer({ status: 'ok', preview });
      else await run.fill(preview);
      await shot(`${name}-${width}`, screen.getByTestId('benefit-effective-card'));
      cleanup();
    }
  });
  // Not ticked, without a date, in use and unticked are printed by test/leave-benefit-date-any-date-card-52307561.browser.test.tsx.
  it.each([375, 1360] as const)('ticked with a date, and View history, at %i px', async (width) => {
    const run = await mount('en', width);
    await run.fill(comparison());
    await shot(`ticked-${width}`, screen.getByTestId('benefit-effective-card'));
    await act(async () => { screen.getByTestId('benefit-effective-view-history').click(); });
    const panel = await screen.findByTestId('benefit-effective-history');
    // The panel slides in from the right: measure it where it comes to rest.
    await waitFor(() => expect(screen.getByRole('dialog').getBoundingClientRect().right).toBeLessThanOrEqual(width + 0.5), { timeout: 5000 });
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
    // Every line the card's old table had is in the panel, and its last column is on the screen of a desktop.
    const last = [...panel.querySelectorAll('tr')].flatMap((row) => [...row.children]).map((cell) => cell.getBoundingClientRect().right);
    if (width === 1360) expect(Math.max(...last)).toBeLessThanOrEqual(width);
    await shot(`history-${width}`, screen.getByRole('dialog'));
  });
});
