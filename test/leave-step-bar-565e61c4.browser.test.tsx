/**
 * Board 565e61c4, drawn anew by 10581fd1 — THE STEP BAR OF A LEAVE TYPE, measured in a real engine (jsdom computes no layout) in
 * the rooms the page leaves it from 1920 down to 375 pixels, with the side menu as icons and wide, in six languages:
 *
 *   · all the steps stand in one row, as large as each other; no name or description is cut: a long one goes on to the next line,
 *     and no English word is broken;
 *   · with room every description stands under its name; with less only the open step's, on a line below; on a phone five numbers
 *     or ticks, and the open step's name and description below;
 *   · the bar and each of its steps stand at the same place and are as large whichever step is open, so the page below does not
 *     move from step to step; with four steps (Replacement Leave) and three (No Balance) too;
 *   · the open step is blue, a completed one green with a tick, the rest grey with their number, in light and dark, and every word
 *     has the contrast text needs;
 *   · the keyboard goes through the other steps in order, and shows where it is.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { StepProgress } from '../components/ui/step-progress';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
/** The window, the room the page leaves the bar (side menu as icons, then wide), and how the bar is drawn in it. */
const WIDTHS = [
  [1920, 1824, 'all'], [1280, 1184, 'all'], [1280, 1000, 'all'],
  [1024, 928, 'one'], [768, 672, 'one'], [768, 500, 'one'],
  [375, 343, 'numbers'],
] as const;
const FIVE = ['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables', 'leavePayrollImpact'] as const;
const FOUR = FIVE.filter((key) => key !== 'entitlementTables');
const THREE = FOUR.filter((key) => key !== 'leavePolicy');
type Step = (typeof FIVE)[number];

async function mount(locale: Locale, [width, room]: readonly [number, number, ...unknown[]], current: Step, steps: readonly Step[] = FIVE, finished: readonly Step[] = steps) {
  await page.viewport(width, 800);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  const words = CATALOGUES[locale].admin.leaveConfigMap;
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale]}>
      <div data-testid="room" style={{ width: room }}>
        <StepProgress
          ariaLabel={words.stepsLabel}
          current={current}
          finished={[...finished]}
          steps={steps.map((key) => ({ key, label: words.item[key], description: words.stepDescription[key], href: `#${key}` }))}
        />
        <p data-testid="below">Below</p>
      </div>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const rect = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2); };
const shown = (el: Element) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
/** Every piece of text a sighted reader sees in one step: the innermost elements with words of their own. */
const texts = (li: Element) =>
  [...li.querySelectorAll<HTMLElement>('span')].filter((el) => !el.closest('.sr-only') && shown(el) && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()));
/** Words outside the element that holds them, or outside their step. */
function cut(li: Element): string[] {
  const step = li.getBoundingClientRect();
  return texts(li).flatMap((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    const over = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible';
    return over || r.right > step.right + 0.5 || r.left < step.left - 0.5 || r.bottom > step.bottom + 0.5 ? [el.textContent!] : [];
  });
}
/** A colour as the screen paints it: red, green, blue (0 to 255) and how solid it is. */
function paint(colour: string): [number, number, number, number] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.fillStyle = colour;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  return [red!, green!, blue!, alpha! / 255];
}
/** The contrast of an element's words against what is painted behind them. */
function contrast(el: Element): number {
  const layers: [number, number, number, number][] = [];
  for (let at: Element | null = el; at; at = at.parentElement) layers.push(paint(getComputedStyle(at).backgroundColor));
  const over = (top: readonly number[], under: readonly number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
  const behind = layers.reverse().reduce<number[]>((under, layer) => over(layer, under), [255, 255, 255]);
  const light = (colour: readonly number[]) => {
    const [red, green, blue] = colour.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const [a, b] = [light(over(paint(getComputedStyle(el).color), behind)), light(behind)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** On how many lines the words of an element stand. */
function lineCount(el: Element): number {
  const range = document.createRange();
  range.selectNodeContents(el);
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
}
const cases = LOCALES.flatMap((locale) => WIDTHS.map((size) => [locale, size[0], size[1], size] as const));
const line = () => screen.getByTestId('step-progress-description');

describe('the step bar of a leave type', () => {
  it.each(cases)('%s in a window of %i with %i for the bar: nothing is cut, and nothing moves from step to step', async (locale, _window, _room, size) => {
    const words = CATALOGUES[locale].admin.leaveConfigMap;
    const drawing = size[2];
    for (const steps of [FIVE, FOUR, THREE]) {
      let first: unknown = null;
      for (const current of steps) {
        for (const finished of [steps, [steps[0]!]]) {
          await mount(locale, size, current, steps, finished);
          const items = screen.getAllByRole('listitem');
          expect(items).toHaveLength(steps.length);
          const said = `${current}, ${finished.length} completed`;
          expect(items.flatMap(cut), said).toEqual([]);
          const room = screen.getByTestId('room').getBoundingClientRect();
          expect(Math.max(...items.map((li) => li.getBoundingClientRect().right)), said).toBeLessThanOrEqual(room.right + 0.5);
          const boxes = items.map((li) => rect(li.firstElementChild!));
          expect(new Set(boxes.map(([, top]) => top)).size, `${said}: one row`).toBe(1);
          expect(new Set(boxes.map(([, , , height]) => height)).size, `${said}: as high as each other`).toBe(1);
          const places = { bar: rect(screen.getByTestId('step-progress')), steps: boxes, below: rect(screen.getByTestId('below')) };
          first ??= places;
          expect(places, said).toEqual(first);

          const named = items.map((li) => texts(li).map((el) => el.textContent));
          const below = [...screen.getByTestId('step-progress').querySelectorAll(':scope > p')].filter(shown);
          if (drawing === 'all') {
            for (const [i, drawn] of named.entries()) {
              expect(drawn).toContain(words.item[steps[i]!]);
              expect(drawn).toContain(words.stepDescription[steps[i]!]);
            }
            expect(below).toEqual([]);
          } else {
            // The open step's description alone, whole, on the line below.
            expect(below.at(-1)).toBe(line());
            expect(line()).toHaveTextContent(words.stepDescription[current]);
            const sentence = line().firstElementChild!.getBoundingClientRect();
            expect(sentence.right).toBeLessThanOrEqual(room.right + 0.5);
            for (const [i, drawn] of named.entries()) {
              expect(drawn).not.toContain(words.stepDescription[steps[i]!]);
              if (drawing === 'one') expect(drawn).toContain(words.item[steps[i]!]);
              else expect(drawn).not.toContain(words.item[steps[i]!]);
            }
            expect(below).toHaveLength(drawing === 'one' ? 1 : 2);
            if (drawing === 'numbers') {
              expect(below[0]).toHaveTextContent(words.item[current]);
              expect(below[0]!.scrollWidth, 'its name is whole').toBeLessThanOrEqual(below[0]!.clientWidth);
            }
          }
          if (locale === 'en') {
            for (const el of items.flatMap(texts)) {
              const lines = lineCount(el);
              expect(lines, `${el.textContent}: no word is broken`).toBeLessThanOrEqual(el.textContent!.trim().split(/\s+/).length);
              expect(lines, el.textContent!).toBeLessThanOrEqual(size[1] >= 1184 ? 3 : 4);
            }
          }
          cleanup();
        }
      }
    }
  }, 120_000);

  it.each(['light', 'dark'])('%s: the open step is blue, a completed one green, the rest grey, and every word can be read', async (mode) => {
    document.documentElement.classList.toggle('dark', mode === 'dark');
    for (const size of [WIDTHS[1], WIDTHS[4], WIDTHS[6]]) {
      await mount('en', size, 'leaveApplicationRules', FIVE, ['leaveTypes', 'leavePolicy']);
      document.body.style.background = getComputedStyle(document.documentElement).getPropertyValue('--background');
      const items = screen.getAllByRole('listitem');
      const hue = (el: Element) => {
        const [red, green, blue] = paint(getComputedStyle(el).backgroundColor);
        if (Math.max(red, green, blue) - Math.min(red, green, blue) < 40) return 'grey';
        return blue > green ? 'blue' : 'green';
      };
      const circles = items.map((li) => li.querySelector('.tabular-nums')!);
      expect(circles.map(hue)).toEqual(['green', 'green', 'blue', 'grey', 'grey']);
      expect(circles.map((el) => el.querySelector('svg') !== null || el.textContent)).toEqual([true, true, '3', '4', '5']);
      for (const el of [...items.flatMap(texts), ...[...screen.getByTestId('step-progress').querySelectorAll(':scope > p')].filter(shown)]) {
        expect(contrast(el), `${mode}, ${size[1]}: ${el.textContent}`).toBeGreaterThanOrEqual(4.5);
      }
      cleanup();
    }
    document.body.style.background = '';
  });

  it('the keyboard goes through the other steps in order and shows where it is; each says its name and state', async () => {
    const words = en.admin.leaveConfigMap.item;
    const state = en.components.stepProgress;
    for (const size of WIDTHS) {
      await mount('en', size, 'leaveApplicationRules', FIVE, ['leaveTypes', 'leavePayrollImpact']);
      expect(document.querySelector('[aria-current="step"]')!.textContent).toContain(words.leaveApplicationRules);
      const visited: string[] = [];
      for (let i = 0; i < 4; i++) {
        await userEvent.tab();
        const at = document.activeElement as HTMLElement;
        expect(at.tagName).toBe('A');
        const look = getComputedStyle(at);
        expect(look.outlineStyle !== 'none' || look.boxShadow !== 'none', 'the focus is seen').toBe(true);
        visited.push(at.querySelector('.sr-only')!.textContent!);
      }
      expect(visited).toEqual([
        `${words.leaveTypes}: ${state.stateCompleted}`, `${words.leavePolicy}: ${state.stateNotCompleted}`,
        `${words.entitlementTables}: ${state.stateUpcoming}`, `${words.leavePayrollImpact}: ${state.stateCompleted}`,
      ]);
      cleanup();
    }
  });
});
