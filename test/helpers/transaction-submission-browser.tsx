/** Board aa66fa72 — browser tests only: what the two Transaction Submission browser tests share. Puts a page of the app on the
 * screen with the shell's own margins, and measures where its parts stand and whether they hold still. */
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import { act, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';

/** Resolve the page's own async server components before mounting what is left. */
export async function resolved(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolved));
  if (!isValidElement<{ children?: ReactNode; actions?: ReactNode }>(node)) return node;
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction') return resolved(await (node.type as (p: unknown) => Promise<ReactNode>)(node.props));
  const { children, actions } = node.props;
  if (children === undefined && !isValidElement(actions)) return node;
  // The buttons and badges beside a page title are handed over beside its children.
  const more = isValidElement(actions) ? { actions: await resolved(actions) } : {};
  if (children === undefined) return cloneElement(node, more);
  const inner = await resolved(children);
  return Array.isArray(inner) ? cloneElement(node, more, ...inner) : cloneElement(node, more, inner);
}

export type Width = 'phone' | 'desktop';
export const SIZES: [string, Width][] = [['atelier', 'desktop'], ['atelier', 'phone'], ['classic', 'desktop'], ['classic', 'phone'], ['monolith', 'desktop'], ['monolith', 'phone']];
/** The page column with the shell's own margins: the whole screen on a phone, the room beside the sidebar on a desktop. A number
 *  is the exact width of the screen. */
export async function mount(theme: string, width: Width | number, node: ReactNode, locale = 'en', messages: unknown = en): Promise<HTMLElement> {
  const screenWidth = typeof width === 'number' ? width : width === 'phone' ? 375 : 1360, phone = screenWidth < 768;
  await page.viewport(screenWidth, 900);
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages as never}>
        <main data-testid="main" style={{ boxSizing: 'border-box', height: 900, width: phone ? screenWidth : screenWidth - 248, padding: phone ? '0 16px' : '0 32px', overflowX: 'hidden', overflowY: 'auto' }}>{node}</main>
      </NextIntlClientProvider>,
    );
  });
  return screen.getByTestId('main');
}
export const one = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
/** Where everything of the form stands, measured from the form's own top left corner (so scrolling does not count). */
export const places = (root: string, parts: string) => {
  const from = one(root).getBoundingClientRect();
  return [...document.querySelectorAll(`${root} :is(${parts})`)].map((el, i) => {
    const r = el.getBoundingClientRect(), named = [...el.attributes].find((a) => a.name.startsWith('data-'));
    return `${i} ${el.tagName} ${named ? `${named.name}=${named.value}` : (el as HTMLInputElement).name ?? ''}: ${[r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n)).join(' ')}`;
  });
};
/** Nothing sticks out sideways: only a frame that scrolls inside itself may be wider than the page. */
export const fits = (main: HTMLElement) => {
  expect(main.scrollWidth, 'the page slides sideways').toBeLessThanOrEqual(main.clientWidth);
  const right = main.getBoundingClientRect().right;
  for (const el of main.querySelectorAll('input:not([type="hidden"]), select, button, a, h1, h2, p')) {
    if (el.closest('.ui-table-wrap') || el.closest('.sr-only') || !el.getClientRects().length) continue;
    expect(el.getBoundingClientRect().right, `"${el.textContent?.slice(0, 40)}" sticks out`).toBeLessThanOrEqual(right + 0.5);
  }
};
export const click = (el: Element) => page.elementLocator(el).click();
export const button = (root: Element, name: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(name) || b.getAttribute('aria-label')?.includes(name));
/** Looks at the parts on every frame from now on, so that a jump that is over again before a step ends is seen too. A part that
 *  disappears or comes back counts as well. `still` says what was seen since, and looks on. */
export function watching(root: string, parts: string) {
  /** A pressed button is drawn slightly smaller for a moment; its middle and its laid-out size do not change. */
  const now = () => {
    const from = one(root).getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(`${root} :is(${parts})`)].map((el, i) => {
      const r = el.getBoundingClientRect(), named = [...el.attributes].find((a) => a.name.startsWith('data-'))?.name ?? '';
      const at = el.tagName === 'BUTTON' ? [r.left - from.left + r.width / 2, r.top - from.top + r.height / 2, el.offsetWidth, el.offsetHeight] : [r.left - from.left, r.top - from.top, r.width, r.height];
      return `${i} ${el.tagName} ${named}: ${at.map((n) => Math.round(n)).join(' ')}`;
    });
  };
  const first = now();
  expect(first.length, 'nothing is measured').toBeGreaterThan(0);
  let jumped: string[] | null = null, frame = 0, seen = 0;
  const look = () => {
    seen++;
    if (!jumped && document.querySelector(root)) { const at = now(); if (at.join() !== first.join()) jumped = at; }
    frame = requestAnimationFrame(look);
  };
  frame = requestAnimationFrame(look);
  return {
    still: async (step: string) => {
      const from = seen;
      await expect.poll(() => seen, { timeout: 5000 }).toBeGreaterThan(from + 1);
      expect(jumped ?? first, `moved: ${step}`).toEqual(first);
      expect(now(), `moved: ${step}`).toEqual(first);
    },
    stop: () => cancelAnimationFrame(frame),
  };
}
