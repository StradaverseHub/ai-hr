/**
 * Board 565e61c4 — THE STEP BAR OF A LEAVE TYPE WITH FIVE STEPS, measured in a real engine (jsdom computes no layout), at
 * 1280, 768 and 390 pixels, in six languages:
 *
 *   · no name, description or state is cut: a long one goes on to the next line;
 *   · descriptions start on one line across the bar, and so do the states; at 1280 pixels every English text is at most two
 *     lines, and at 768 no English word is broken;
 *   · the bar and each of its steps stand at the same place and are as large whichever step is open, although the open one
 *     is in bold, so the page below does not move from tab to tab; with four steps (Replacement Leave) too;
 *   · on a phone: five numbers or ticks, and the open step's name below;
 *   · the keyboard goes through the other four steps in order, and shows where it is.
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
/** The window, and the room the application's frame leaves the bar beside the side menu (as 69d66f90-leave-config-rendered
 *  draws it). */
const WIDTHS = [[1280, 968], [768, 456], [390, 358]] as const;
const FIVE = ['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables', 'leavePayrollImpact'] as const;
const FOUR = FIVE.filter((key) => key !== 'entitlementTables');
type Step = (typeof FIVE)[number];

async function mount(locale: Locale, [width, room]: (typeof WIDTHS)[number], current: Step, steps: readonly Step[] = FIVE, finished: readonly Step[] = steps) {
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
/** On how many lines the words of an element stand. */
function lineCount(el: Element): number {
  const range = document.createRange();
  range.selectNodeContents(el);
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
}
const cases = LOCALES.flatMap((locale) => WIDTHS.map((size) => [locale, size[0], size] as const));

describe('the step bar with five steps', () => {
  it.each(cases)('%s at %i pixels: nothing is cut, and nothing moves from step to step', async (locale, width, size) => {
    const words = CATALOGUES[locale].admin.leaveConfigMap;
    for (const steps of [FIVE, FOUR]) {
      let first: unknown = null;
      for (const current of steps) {
        // Also with nothing completed but the first: "Not completed" and "Upcoming" are the long states.
        for (const finished of [steps, [steps[0]!]]) {
          await mount(locale, size, current, steps, finished);
          const items = screen.getAllByRole('listitem');
          expect(items).toHaveLength(steps.length);
          const said = `${current}, ${finished.length} completed`;
          expect(items.flatMap(cut), said).toEqual([]);
          const room = screen.getByTestId('room').getBoundingClientRect();
          expect(Math.max(...items.map((li) => li.getBoundingClientRect().right)), said).toBeLessThanOrEqual(room.right + 0.5);
          const places = { bar: rect(screen.getByTestId('step-progress')), steps: items.map(rect), below: rect(screen.getByTestId('below')) };
          first ??= places;
          expect(places, said).toEqual(first);
          if (width === 390) {
            expect(items.map((li) => texts(li).map((el) => el.textContent).join('')).join('')).not.toContain(words.item[current]);
            const below = [...screen.getByTestId('step-progress').querySelectorAll('p')].filter(shown);
            expect(below.map((p) => p.textContent)).toEqual([expect.stringContaining(words.item[current])]);
            expect(below[0]!.scrollWidth, 'its name is whole').toBeLessThanOrEqual(below[0]!.clientWidth);
          } else {
            for (const [i, li] of items.entries()) {
              const drawn = texts(li).map((el) => el.textContent);
              expect(drawn).toContain(words.item[steps[i]!]);
              expect(drawn).toContain(words.stepDescription[steps[i]!]);
            }
            const lineOf = (pick: (li: Element) => Element) => new Set(items.map((li) => Math.round(pick(li).getBoundingClientRect().top)));
            if (locale === 'en') {
              for (const el of items.flatMap(texts)) {
                const lines = lineCount(el);
                if (width === 1280) expect(lines, el.textContent!).toBeLessThanOrEqual(2);
                expect(lines, `${el.textContent}: no word is broken`).toBeLessThanOrEqual(el.textContent!.trim().split(/\s+/).length);
              }
            }
            expect(lineOf((li) => texts(li).at(-2)!).size, `${said}: descriptions on one line`).toBe(1);
            expect(lineOf((li) => texts(li).at(-1)!).size, `${said}: states on one line`).toBe(1);
          }
          cleanup();
        }
      }
    }
  }, 60_000);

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
