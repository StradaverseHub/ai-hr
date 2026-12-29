/**
 * 52307561 — the Benefit Effective card with any date, drawn by a real engine (jsdom computes no layout), on a desktop and on a
 * 375 px phone, in six languages, light and dark:
 *   · ticking and unticking, a date before the employee joined, one that is cleared and one that is taken back move no field by
 *     half a pixel;
 *   · every part that has more to show has a bar in sight, dark enough to see, and no part that does not;
 *   · Tab reaches each of those parts, with an outline, and the arrow keys scroll it; so in View history;
 *   · the approved pictures are read whole on a desktop, and the date is as grey as the Job Grade while it cannot be entered.
 * What the card says and sends is test/leave-benefit-date-any-date-card-52307561.dom.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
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
import type { LeaveBenefitDateHistoryAnswer } from '../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import type { LeaveBenefitDatePreview } from '../lib/leave-benefit-date';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { boxPlaces, cardPlaces, fixedPlaces } from './helpers/leave-benefit-date-places';
import { beforeJoining, comparison, history, inUseNow, noChange, oneGrade } from './helpers/leave-benefit-date-preview';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
type Width = 375 | 1360;
const LOCALES = Object.keys(RAW) as Locale[];
const CASES = LOCALES.flatMap((locale) => ([375, 1360] as const).map((width) => [locale, width] as const));

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

/** The card on the page. `answer` gives the comparison for the date asked about (undefined = the date in use, as the card opens). */
async function mount(locale: Locale, width: Width, answer: (benefitOn: string | undefined) => LeaveBenefitDatePreview,
  p: { dark?: boolean; history?: LeaveBenefitDateHistoryAnswer; inUse?: string; gradeStartedOn?: string; left?: boolean } = {}) {
  await page.viewport(width, 1100);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', !!p.dark);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <ActionFeedbackProvider><main style={{ boxSizing: 'border-box', width: width === 375 ? 375 : 1112, padding: width === 375 ? '0 16px' : '0 32px' }}>
          <LeaveBenefitDateCard employmentId="emp-fictional" gradeName="JG2" gradeStartedOn={p.gradeStartedOn ?? '2026-07-01'} inUse={p.inUse ?? null} unavailable={p.left ? 'employeeLeft' : null}
            canEdit movementHref="/movement" tablesHref="/tables" askAfterMs={0}
            preview={async (input) => ({ status: 'ok', preview: answer(input.benefitOn) })} save={async () => ({ status: 'saved', message: 'Saved.' })}
            history={async () => p.history ?? history} />
        </main></ActionFeedbackProvider>
      </NextIntlClientProvider>,
    );
  });
  if (p.inUse) await answered();
}
const answered = () => waitFor(() => expect(document.querySelector('[data-stale]')).toHaveAttribute('data-stale', 'false'));
const box = () => document.querySelector<HTMLInputElement>('input[name="followsBenefitDate"]')!;
const date = () => document.querySelector<HTMLInputElement>('input[name="benefitEffectiveDate"]')!;
const tick = () => act(async () => { box().click(); });
const change = async (value: string) => {
  await act(async () => { fireEvent.change(date(), { target: { value } }); });
  // Without a date there is nothing to wait for.
  if (value) await answered();
};
/** What HR does for a new date: tick the box, then enter it. */
const tickAndEnter = async (value = '2026-10-01') => { await tick(); await change(value); };
const card = () => screen.getByTestId('benefit-effective-card');
/** Whether the ground of the date is that of the Job Grade, which nobody enters here. Read at rest: a colour that has not begun to
 *  change, or is on its way, says neither. */
const expectDateGrey = (grey: boolean) => waitFor(() => {
  const [grade, entered] = [card().querySelector('input[readonly]')!, card().querySelector('[data-date-field]')!];
  const ground = (el: Element) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).opacity].join(' ');
  expect([entered.getAnimations().length, ground(entered) === ground(grade)]).toEqual([0, grey]);
});
const scrolled = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('.report-scroll')];
const wayOf = (which: 'not-ticked' | 'ticked') => screen.getByTestId(`benefit-effective-${which}`).querySelector<HTMLElement>('.report-scroll')!;

// ── What a bar looks like ─────────────────────────────────────────────────────────────────────────────────────
const canvas = document.createElement('canvas');
canvas.width = canvas.height = 1;
const pixel = canvas.getContext('2d', { willReadFrequently: true })!;
/** Colours laid over each other as the engine paints them, whatever notation they are written in: how bright the result is. */
function brightness(colors: string[]): number {
  pixel.fillStyle = '#fff';
  pixel.fillRect(0, 0, 1, 1);
  for (const color of colors) { pixel.fillStyle = color; pixel.fillRect(0, 0, 1, 1); }
  return [...pixel.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const groundOf = (el: Element) => {
  const layers: string[] = [];
  for (let up: Element | null = el; up; up = up.parentElement) layers.unshift(getComputedStyle(up).backgroundColor);
  return layers;
};
const resolved = (value: string, el: Element) => {
  const probe = document.createElement('i');
  probe.style.color = value;
  el.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
};
/** The bar of a box, on one side: how thick it is, and how far its handle stands out from what is behind the box. The device's
 *  own bar takes room beside the content; where it takes none, the box draws one over its edge. null = there is no bar. */
function barOf(el: HTMLElement, side: 'down' | 'across') {
  const ground = brightness(groundOf(el));
  const room = side === 'down' ? el.offsetWidth - el.clientWidth : el.offsetHeight - el.clientHeight;
  if (room > 0) return { own: false, thick: room, contrast: contrast(brightness([...groundOf(el), resolved('var(--report-scroll-thumb)', el)]), ground) };
  const bar = [...el.parentElement!.children].find((sibling) => sibling.getAttribute('data-scroll-bar') === side) as HTMLElement;
  if (bar.hidden) return null;
  const [track, handle, frame] = [bar, bar.firstElementChild!, el].map((part) => part.getBoundingClientRect());
  expect(track.width * track.height * handle.width * handle.height).toBeGreaterThan(0);
  for (const part of [track, handle]) {
    expect([part.left >= frame.left - 0.5, part.right <= frame.right + 1.5, part.top >= frame.top - 0.5, part.bottom <= frame.bottom + 1.5]).toEqual([true, true, true, true]);
  }
  return { own: true, thick: side === 'down' ? handle.width : handle.height, contrast: contrast(brightness([...groundOf(el), getComputedStyle(bar.firstElementChild!).backgroundColor]), ground) };
}
const more = (el: HTMLElement) => ({ down: el.scrollHeight > el.clientHeight + 1, across: el.scrollWidth > el.clientWidth + 1 });

/** A bar where there is more, none where there is not, and the keyboard stops at exactly the same boxes. */
function expectBars(root: ParentNode = document) {
  const boxes = scrolled(root);
  expect(boxes.length).toBeGreaterThan(0);
  for (const el of boxes) {
    const [named, { down, across }] = [el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.parentElement!.getAttribute('aria-label') ?? '', more(el)];
    for (const [side, needed] of [['down', down], ['across', across]] as const) {
      const bar = barOf(el, side);
      expect(bar !== null, `${named}: a bar ${side}`).toBe(needed);
      if (!bar) continue;
      expect(bar.thick, named).toBeGreaterThanOrEqual(6);
      expect(bar.contrast, `${named}: the handle against the box`).toBeGreaterThanOrEqual(3);
    }
    const stop = down || across;
    expect([el.getAttribute('role'), el.getAttribute('tabindex'), !!el.getAttribute('aria-label')], named).toEqual(stop ? ['region', '0', true] : [null, null, false]);
  }
  return boxes.filter((el) => more(el).down || more(el).across);
}

describe('the card holds still', () => {
  it.each(CASES.flatMap(([locale, width]) => (['light', 'dark'] as const).map((mode) => [locale, width, mode] as const)))(
    '%s at %i px, %s: ticked, any date, cleared, and unticked again', async (locale, width, mode) => {
      await mount(locale, width, (benefitOn) => (benefitOn === '2015-01-01' ? beforeJoining() : noChange('earlierGradeNotRecorded', { benefitOn })), { dark: mode === 'dark' });
      const [closed, top] = [cardPlaces(), fixedPlaces()];
      expect(date()).toBeDisabled();
      await expectDateGrey(true);
      await tick();
      expect([date().disabled, date().value]).toEqual([false, '']);
      const open = cardPlaces();
      expect(Object.keys(open).length).toBeGreaterThan(12);
      const still = (when: string) => expect([fixedPlaces(), cardPlaces()], when).toEqual([top, open]);
      still('ticked');
      await expectDateGrey(false);
      await change('2015-01-01');
      still('a date before the employee joined');
      const boxes = boxPlaces();
      await change('9999-12-31');
      still('the last year there is');
      expect(boxPlaces()).toEqual(boxes);
      await change('');
      expect(screen.getByTestId('benefit-effective-enter-date')).toBeVisible();
      still('the date is cleared');
      await change('2015-01-01');
      still('and entered again');
      await tick();
      expect([date().disabled, date().value]).toEqual([true, '']);
      expect([fixedPlaces(), cardPlaces()], 'unticked, and nothing is left below').toEqual([top, closed]);
      await expectDateGrey(true);
    });
});

describe('the parts that scroll', () => {
  it.each(LOCALES.flatMap((locale) => ([[375, false], [375, true], [1360, false], [1360, true]] as const).map(([width, dark]) => [locale, width, dark ? 'dark' : 'light'] as const)))(
    '%s at %i px, %s: a bar in sight wherever there is more, and nowhere else', async (locale, width, mode) => {
      // Eight leave types in each box: more than either box shows on a phone.
      await mount(locale, width, () => noChange('earlierGradeNotRecorded', { frozen: ['Birthday Leave', 'Examination Leave', 'Compassionate Leave'], notSplit: ['Family Care Leave', 'Hospitalisation Leave', 'Marriage Leave'] }), { dark: mode === 'dark' });
      await tickAndEnter();
      expectBars();
      const edge = card().getBoundingClientRect().right + 0.5;
      expect([...card().querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`)).toEqual([]);
    });

  it.each([375, 1360] as const)('at %i px Tab reaches each of them, with an outline, and the arrow keys scroll it', async (width) => {
    // Twelve more leave types, so that both boxes have more to show on a desktop as well.
    const same = Array.from({ length: 20 }, (_, i) => ({ leaveTypeId: `type-${i}`, leaveType: `Fictional Leave ${i + 1}`, days: i + 1 }));
    await mount('en', width, () => noChange('oneGrade', { same, notSplit: same.map((row) => row.leaveType) }));
    await tickAndEnter();
    const boxes = expectBars();
    expect(boxes).toEqual(expect.arrayContaining([wayOf('not-ticked'), wayOf('ticked'), screen.getByTestId('benefit-effective-notes')]));
    const reached = new Set<Element>();
    // The date takes a stop for its day, its month, its year and its calendar.
    for (let i = 0; i < 25 && reached.size < boxes.length; i++) {
      await userEvent.tab();
      const at = document.activeElement as HTMLElement;
      if (!boxes.includes(at)) continue;
      reached.add(at);
      const { outlineStyle, outlineWidth } = getComputedStyle(at);
      expect([outlineStyle === 'none', parseFloat(outlineWidth) >= 1], at.getAttribute('aria-label')!).toEqual([false, true]);
      expect(at.scrollTop).toBe(0);
      const handle = [...at.parentElement!.children].find((el) => el.getAttribute('data-scroll-bar') === 'down')!.firstElementChild!;
      const top = handle.getBoundingClientRect().top;
      await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
      await waitFor(() => expect(at.scrollTop).toBeGreaterThan(0));
      // Where the box draws the bar itself, its handle goes along.
      if (barOf(at, 'down')!.own) await waitFor(() => expect(handle.getBoundingClientRect().top).toBeGreaterThan(top));
      await userEvent.keyboard('{End}');
      await waitFor(() => expect(at.scrollTop).toBeGreaterThanOrEqual(at.scrollHeight - at.clientHeight - 1));
      barOf(at, 'down');
    }
    expect(reached.size).toBe(boxes.length);
  });

  it.each([[375, 'light'], [375, 'dark'], [1360, 'light'], [1360, 'dark']] as const)('View history at %i px, %s: its lists go down and, on a phone, sideways', async (width, mode) => {
    if (history.status !== 'ok') throw new Error('no history');
    const [, ended] = history.dates;
    const dates = Array.from({ length: 40 }, (_, i) => ({ ...ended, id: `date-${i}` }));
    await mount('en', width, () => comparison(), { dark: mode === 'dark', history: { ...history, dates } });
    await act(async () => { screen.getByTestId('benefit-effective-view-history').click(); });
    const panel = await screen.findByTestId('benefit-effective-history');
    await waitFor(() => expect(screen.getByRole('dialog').getBoundingClientRect().right).toBeLessThanOrEqual(width + 0.5), { timeout: 5000 });
    const dialog = screen.getByRole('dialog');
    expect(more(panel).down).toBe(true);
    // One bar down, at the edge of the panel: the panel itself has nothing left to scroll.
    const body = dialog.querySelector<HTMLElement>('[data-drawer-body]')!;
    expect(body.scrollHeight).toBeLessThanOrEqual(body.clientHeight);
    const boxes = expectBars(dialog);
    expect(boxes.length).toBe(width === 375 ? 3 : 1);
    act(() => panel.focus());
    expect(document.activeElement).toBe(panel);
    await userEvent.keyboard('{End}');
    // Where the scroll comes to rest, not a frame before it: an engine may glide the last pixel.
    await waitFor(() => expect(panel.lastElementChild!.getBoundingClientRect().bottom).toBeLessThanOrEqual(panel.getBoundingClientRect().bottom + 0.5));
    expect(panel.scrollTop).toBeGreaterThanOrEqual(panel.scrollHeight - panel.clientHeight - 1);
    if (width === 375) {
      // The bar across is below the last row, not on it.
      for (const list of boxes.filter((el) => el !== panel)) {
        const bar = [...list.parentElement!.children].find((el) => el.getAttribute('data-scroll-bar') === 'across') as HTMLElement;
        if (!bar.hidden) expect(bar.getBoundingClientRect().top).toBeGreaterThanOrEqual(list.querySelector('tbody')!.getBoundingClientRect().bottom - 0.5);
      }
      const table = boxes.find((el) => el !== panel)!;
      act(() => table.focus());
      await userEvent.keyboard('{ArrowRight}{ArrowRight}');
      await waitFor(() => expect(table.scrollLeft).toBeGreaterThan(0));
    }
  });
});

describe('it fits', () => {
  it.each(LOCALES)('%s on a desktop: the approved date before she joined is read without scrolling', async (locale) => {
    await mount(locale, 1360, () => beforeJoining());
    await tickAndEnter('2015-01-01');
    for (const el of [wayOf('not-ticked'), wayOf('ticked'), screen.getByTestId('benefit-effective-notes')]) {
      expect(more(el), el.getAttribute('aria-label') ?? 'notes').toEqual({ down: false, across: false });
    }
    // The longest reason there is: whole where it fits, and with its bar in sight where it does not.
    expectBars();
  });
});

/** The approved pictures, as the real engine draws them: printed once, for whoever reviews the run. */
describe('the pictures', () => {
  const shot = async (name: string, element: HTMLElement) => {
    await page.viewport(window.innerWidth, Math.ceil(element.getBoundingClientRect().height) + 8);
    window.scrollTo(0, 0);
    const image = await page.screenshot({ element, path: `../.vitest-attachments/52307561-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('BENEFIT_EFFECTIVE_PREVIEW ' + JSON.stringify({ name: `52307561-${name}`, png: image.base64 }));
  };
  it.each([[375, 'light', 'en'], [1360, 'light', 'en'], [1360, 'dark', 'en'], [375, 'light', 'ta']] as const)('at %i px, %s, %s', async (width, mode, locale) => {
    const dark = mode === 'dark';
    const taken = async (name: string) => { await shot(`${name}-${width}-${mode}-${locale}`, card()); cleanup(); };
    // Revision 2: as it opens, ticked without a date, in use, unticked and not saved, and an employee who has left.
    await mount(locale, width, () => comparison(), { dark });
    await taken('not-ticked');
    await mount(locale, width, () => comparison(), { dark });
    await tick();
    await taken('no-date');
    await mount(locale, width, () => comparison(), { dark });
    await tickAndEnter();
    await taken('ticked');
    await mount(locale, width, () => inUseNow(), { dark, inUse: '2026-10-01' });
    await taken('in-use');
    await mount(locale, width, () => inUseNow(), { dark, inUse: '2026-10-01' });
    await tick();
    await taken('in-use-unticked');
    await mount(locale, width, () => comparison(), { dark, left: true });
    await taken('left');
    // Revision 1: a date before she joined, and one Job Grade since joining.
    await mount(locale, width, () => beforeJoining(), { dark });
    await tickAndEnter('2015-01-01');
    await taken('before-joining');
    await mount(locale, width, () => oneGrade(), { dark, gradeStartedOn: '2024-01-15' });
    await tickAndEnter('2024-01-15');
    await taken('one-grade-ticked');
  });
});
