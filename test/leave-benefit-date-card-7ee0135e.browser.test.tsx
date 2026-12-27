/**
 * 7ee0135e revision 3, stage 1 — "The card holds still", measured in a real engine (jsdom computes no layout), on a desktop and on
 * a 375 px phone, in six languages: ticking, unticking, changing the date, a comparison that is slow or fails, a date that is
 * refused, a refused save, a balance below zero and a saved date move no field, no box and no button by half a pixel. On the phone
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
import { comparison, history, inUseNow, nextYearDate, toCome, toComeInUse, wrongDate } from './helpers/leave-benefit-date-preview';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const CASES = (Object.keys(RAW) as Locale[]).flatMap((locale) => ([375, 1360] as const).map((width) => [locale, width] as const));

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

/** The card on the page, with answers the test gives by hand. */
async function mount(locale: Locale, width: 375 | 1360) {
  await page.viewport(width, 1100);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const asked: ((answer: LeaveBenefitDatePreviewAnswer) => void)[] = [];
  const saved: ((answer: LeaveBenefitDateSaveAnswer) => void)[] = [];
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <ActionFeedbackProvider><main data-testid="main" style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1112, padding: width === 375 ? '0 16px' : '0 32px' }}>
        <LeaveBenefitDateCard employmentId="emp-fictional" gradeName="JG2" inUse={null} canEdit movementHref="/movement" tablesHref="/tables" askAfterMs={0}
          preview={() => new Promise((resolve) => { asked.push(resolve); })} save={() => new Promise((resolve) => { saved.push(resolve); })}
          history={async () => history} />
      </main></ActionFeedbackProvider>
    </NextIntlClientProvider>,
  );
  await waitFor(() => expect(asked).toHaveLength(1));
  return {
    answer: (value: LeaveBenefitDatePreviewAnswer) => act(async () => { asked.at(-1)!(value); }),
    answerSave: (value: LeaveBenefitDateSaveAnswer) => act(async () => { saved.at(-1)!(value); }),
    waitAsked: (count: number) => waitFor(() => expect(asked).toHaveLength(count)),
  };
}

/** Every place on the card that must stay where it is: fields, buttons, links, headings and boxes. What is inside the notes and
 * inside the message's area comes and goes there; the two themselves stay. */
function places() {
  const card = screen.getByTestId('benefit-effective-card');
  const boxes = ['not-ticked', 'ticked', 'notes', 'area'].map((name) => screen.getByTestId(`benefit-effective-${name}`));
  const changing = boxes.slice(2);
  const fields = [...card.querySelectorAll('input, button, a, h3, form, label')].filter((el) => !changing.some((area) => area.contains(el)));
  const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(' '); };
  // A line of text may say something else and be longer or shorter; where it starts, and the height it takes, may not change.
  const line = (el: Element) => { const [left, top, , height] = at(el).split(' '); return [left, top, height].join(' '); };
  return Object.fromEntries([card, ...boxes, ...fields].map((el, i) => [`${i} ${el.tagName} ${el.getAttribute('data-testid') ?? el.getAttribute('name') ?? ''}`, ['A', 'H3', 'LABEL'].includes(el.tagName) ? line(el) : at(el)]));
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
    const before = places();
    expect(Object.keys(before).length).toBeGreaterThan(12);
    const still = (when: string) => expect(places(), when).toEqual(before);
    const box = () => document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!;
    const date = () => document.querySelector<HTMLInputElement>('input[name="benefitEffectiveDate"]')!;
    const reason = () => document.querySelector<HTMLInputElement>('input[name="leaveBenefitDateReason"]')!;
    const change = async (value: string) => { await act(async () => { fireEvent.change(date(), { target: { value } }); }); };

    await run.answer({ status: 'ok', preview: comparison() });
    still('the comparison arrived');
    await act(async () => { box().click(); });
    expect(box().checked).toBe(true);
    still('ticked');
    await act(async () => { box().click(); });
    still('unticked');
    await act(async () => { box().click(); });
    await act(async () => { fireEvent.change(reason(), { target: { value: 'Fictional letter' } }); });
    still('a reason');

    await change('2026-09-01');
    still('another date');
    await run.waitAsked(2);
    still('a comparison that is slow');
    await run.answer({ status: 'refused', message: 'Fictional reference: the figures could not be read this time.' });
    still('a comparison that failed');
    await change('2026-06-30');
    await run.waitAsked(3);
    await run.answer({ status: 'ok', preview: wrongDate('dateBeforeGrade', '2026-06-30') });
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
    await act(async () => { document.querySelector<HTMLInputElement>('input[name="confirmBelowZero"]')!.click(); });
    still('confirmed');
    await act(async () => { fireEvent.submit(reason().form!); });
    still('saving');
    await run.answerSave({ status: 'refused', message: RAW[locale].people.detail.benefitEffective.refusal.previewChanged, preview: comparison() });
    still('a save that was refused');
    await act(async () => { fireEvent.submit(reason().form!); });
    await run.answerSave({ status: 'saved', message: 'Saved.' });
    await run.waitAsked(5);
    still('saved, and read again');
    await run.answer({ status: 'ok', preview: inUseNow() });
    still('in use');
    await change('2026-09-01');
    await run.waitAsked(6);
    await run.answer({ status: 'ok', preview: comparison({ benefitOn: '2026-09-01', notTicked: [], ticked: [], notSplit: ['Annual Leave', 'Medical Leave'], set: { ...set, changes: [] } }) });
    still('nothing differs, and why');
    expect(screen.getByTestId('benefit-effective-notes').textContent).toContain('Annual Leave, Medical Leave');
  });

  it.each(CASES)('%s at %i px, with a date still to come', async (locale, width) => {
    const run = await mount(locale, width);
    const before = places();
    const still = (when: string) => expect(places(), when).toEqual(before);
    const box = () => document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!;
    const change = async (value: string) => { await act(async () => { fireEvent.change(document.querySelector<HTMLInputElement>('input[name="benefitEffectiveDate"]')!, { target: { value } }); }); };
    const reason = () => document.querySelector<HTMLInputElement>('input[name="leaveBenefitDateReason"]')!;

    await run.answer({ status: 'ok', preview: comparison({ asOf: '2026-08-15', benefitOn: '2026-07-01' }) });
    await act(async () => { box().click(); });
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
    await run.answer({ status: 'ok', preview: wrongDate('dateTooLate', '2028-01-01') });
    still('a date that is too late');
    await change('2026-10-01');
    await run.waitAsked(5);
    await run.answer({ status: 'ok', preview: toCome() });
    await act(async () => { fireEvent.change(reason(), { target: { value: 'Fictional letter' } }); });
    await act(async () => { fireEvent.submit(reason().form!); });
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
    await run.answer({ status: 'ok', preview: severalBelowZero() });
    const reason = document.querySelector<HTMLInputElement>('input[name="leaveBenefitDateReason"]')!;
    const save = reason.form!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(document.querySelector('input[name="confirmBelowZero"]')).toBeNull();
    await act(async () => { document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!.click(); });
    await act(async () => { fireEvent.change(reason, { target: { value: 'Fictional letter' } }); });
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
    await act(async () => { fireEvent.submit(reason.form!); });
    expect(confirmation().checked).toBe(true);
    expectConfirmationInSight('while it is being saved');
  });
});

describe('it fits', () => {
  it.each(CASES)('%s at %i px: nothing runs over the edge, and every line can be read by scrolling its own box', async (locale, width) => {
    const run = await mount(locale, width);
    // The approved picture's own sentence under the boxes names two leave types.
    const same = [...comparison().same, { leaveTypeId: 'hospital', leaveType: 'Hospitalisation Leave', days: 60 }];
    await run.answer({ status: 'ok', preview: comparison({ same }) });
    await act(async () => { document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!.click(); });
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
      const run = await mount(locale, width);
      await run.answer({ status: 'ok', preview });
      await act(async () => { document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!.click(); });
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

  it.each(Object.keys(RAW) as Locale[])('%s on a desktop: one balance below zero and the line to tick are read together, without scrolling', async (locale) => {
    const run = await mount(locale, 1360);
    const set = comparison().set!;
    await run.answer({ status: 'ok', preview: comparison({ set: { ...set, belowZero: true, changes: [{ ...set.changes[0], before: 1, after: -2 }] } }) });
    await act(async () => { document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!.click(); });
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
      await run.answer({ status: 'ok', preview });
      await act(async () => { document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!.click(); });
      expect(screen.getByTestId('benefit-effective-below-zero').textContent).toBe(en.people.detail.benefitEffective.belowZeroConfirm);
      await shot(`${name}-${width}`, screen.getByTestId('benefit-effective-card'));
      cleanup();
    }
  });
  it.each([375, 1360] as const)('a date still to come: before Save, after it, and in the next leave year, at %i px', async (width) => {
    for (const [name, preview] of [['to-come', toCome()], ['to-come-saved', toComeInUse()], ['to-come-next-year', nextYearDate()]] as const) {
      const run = await mount('en', width);
      await run.answer({ status: 'ok', preview });
      await act(async () => { document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!.click(); });
      await shot(`${name}-${width}`, screen.getByTestId('benefit-effective-card'));
      cleanup();
    }
  });
  it.each([375, 1360] as const)('not ticked, ticked and View history at %i px', async (width) => {
    const run = await mount('en', width);
    await run.answer({ status: 'ok', preview: comparison() });
    const card = screen.getByTestId('benefit-effective-card');
    await shot(`not-ticked-${width}`, card);
    await act(async () => { document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!.click(); });
    await shot(`ticked-${width}`, card);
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
