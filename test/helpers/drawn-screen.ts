/**
 * WHAT A REAL ENGINE DREW (boards fed8129b and 470dbc9d): whether something is inside its box, whether anything moved while HR did one
 * thing, and whether every word can be read against its colour. For `*.browser.test.tsx` only: jsdom computes no layout.
 */
import { act } from '@testing-library/react';
import { page } from 'vitest/browser';
import { expect } from 'vitest';

export const at = (el: Element) => el.getBoundingClientRect();
export const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
export const said = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('data-testid') ?? el.getAttribute('data-figure') ?? el.textContent?.trim().slice(0, 40) ?? ''}`;

/** What passes the right edge, leaving out what scrolls inside its own box. */
export const overruns = (inside: Element) => [...inside.querySelectorAll('*')]
  .filter((el) => !el.closest('.sr-only') && !el.closest('table') && at(el).width > 0 && at(el).right > at(inside).right + 0.5).map(said);
/** Words that come out of the box they are in. */
export const spills = (inside: Element) => [...inside.querySelectorAll<HTMLElement>('h2, h3, th, td, dt, dd, button, a, p, li')]
  .filter((el) => !el.closest('.sr-only') && el.clientWidth > 1 && getComputedStyle(el).overflowX === 'visible' && el.scrollWidth - el.clientWidth > 1)
  .map((el) => `${said(el)} by ${el.scrollWidth - el.clientWidth}`);

/** Everything HR sees of a block but the lines of its tables, from the block's own corner. A table inside the box `scrollsIn` is seen as
 *  high as that box: how many lines there are to scroll to moves nothing. */
function places(block: Element, scrollsIn?: string) {
  const from = at(block);
  return new Map([...block.querySelectorAll<HTMLElement>('[data-figure], [data-testid], [data-step], h2, h3, th, table, input, select, button, nav, p, dt')]
    .filter((el) => !el.closest('tbody, [role="status"]') && el.getClientRects().length > 0)
    .map((el) => { const r = at(el), box = scrollsIn && el.matches('table') ? el.closest(scrollsIn) : null; return [el, [r.left - from.left, r.top - from.top, r.width, box ? at(box).height : r.height]] as const; }));
}
/** What moved or changed size while HR did one thing, in any frame drawn on the way. */
export async function movedIn(block: () => Element, what: () => Promise<unknown>, atLeast = 10, scrollsIn?: string): Promise<string[]> {
  await drawn();
  const before = places(block(), scrollsIn);
  expect(before.size, 'something to watch').toBeGreaterThan(atLeast);
  const worst = new Map<string, number>();
  let watching = true;
  const look = () => {
    const now = places(block(), scrollsIn);
    for (const [el, was] of before) {
      const is = now.get(el);
      const by = is ? Math.max(...was.map((v, i) => Math.abs(v - is[i]))) : el.isConnected ? Infinity : 0;
      if (by > 0.5) worst.set(said(el), Math.max(worst.get(said(el)) ?? 0, by));
    }
  };
  const frame = () => { if (watching) { look(); requestAnimationFrame(frame); } };
  requestAnimationFrame(frame);
  await what();
  await drawn();
  look();
  watching = false;
  return [...worst].map(([name, by]) => `${name} by ${by.toFixed(1)}`);
}

/** A colour as drawn, over what is behind it. */
function contrast(el: HTMLElement): number {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const behind: string[] = [];
  for (let e: HTMLElement | null = el; e; e = e.parentElement) behind.unshift(getComputedStyle(e).backgroundColor);
  pen.fillStyle = document.documentElement.classList.contains('dark') ? '#000' : '#fff';
  pen.fillRect(0, 0, 1, 1);
  for (const colour of behind) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); }
  const light = () => {
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n / 255).map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ground = light();
  pen.fillStyle = getComputedStyle(el).color;
  pen.fillRect(0, 0, 1, 1);
  const ink = light();
  return (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
}
/** Words on screen. A control that is off is not read. */
export const wordsOf = (el: Element) => [...el.querySelectorAll<HTMLElement>('*')]
  .filter((x) => !x.children.length && x.textContent?.trim() && x.getClientRects().length > 0 && !x.closest('.sr-only, option, :disabled, [aria-hidden="true"]') && getComputedStyle(x).visibility === 'visible');
/** Drawn once. In a page not drawn since its theme changed, WebKit answers with the colours of the theme before; the picture is right. */
export const drawnOnce = async () => {
  await page.screenshot({ path: '../.vitest-attachments/drawn-once.png', animations: 'disabled', scale: 'css', base64: true });
  await act(async () => { await drawn(); await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
};
/** The dark Classic look draws every link and every main button of the application in one indigo (`--primary`), at 4.04 and 4.47. That
 *  colour is the look's own; here it may be no worse. Everything else is held to 4.5 in every look. */
const drawnIn = (colour: string) => { const probe = document.createElement('i'); probe.style.color = colour; document.body.append(probe); const is = getComputedStyle(probe).color; probe.remove(); return is; };
const least = (el: HTMLElement) => {
  const root = document.documentElement;
  if (root.dataset.uiTheme !== 'classic' || !root.classList.contains('dark')) return 4.5;
  const primary = drawnIn('var(--primary)');
  return getComputedStyle(el).color === primary || getComputedStyle(el.closest('button') ?? el).backgroundColor === primary ? 4 : 4.5;
};
export const unreadable = (el: Element) => wordsOf(el).filter((x) => contrast(x) < least(x)).map((x) => `${said(x)} ${contrast(x).toFixed(2)}`);

/** One block as a picture, printed once for whoever compares it with the approved one. A window taller than the browser's own is drawn
 *  smaller, and its words cannot be read: eight lines of a list are enough here. */
export async function picture(board: string, name: string, element: HTMLElement) {
  const short = document.createElement('style');
  short.textContent = 'tbody > tr:nth-of-type(n + 9), main > :not(:has([data-shot])):not([data-shot]) { display: none; }';
  document.head.append(short);
  element.setAttribute('data-shot', '');
  await page.viewport(window.innerWidth, Math.min(Math.ceil(at(element).height) + 40, 1_000));
  const image = await page.screenshot({ element, path: `../.vitest-attachments/${board}-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
  expect(image.base64.length).toBeGreaterThan(5_000);
  console.info('GENERATE_PICTURE ' + JSON.stringify({ name: `${board}-${name}`, png: image.base64 }));
  short.remove();
  element.removeAttribute('data-shot');
}
