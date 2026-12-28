/** Browser tests only: proves that parts of a page hold still. The browser notes, on every frame, where each part stands on
 * the screen (position and size) from `watchPlaces` until `placesSeen`; `moved` gives the parts that stood in more than one
 * place. A part that is not shown is left out until it is. */
import type { Page } from 'playwright';

export type Places = Record<string, string[]>;

export const watchPlaces = (page: Page, parts: string) => page.evaluate((selector) => {
  const w = window as unknown as { places: Record<string, string[]>; stop: boolean };
  w.places = {};
  w.stop = false;
  const tick = () => {
    if (w.stop) return;
    [...document.querySelectorAll<HTMLElement>(selector)].forEach((el, i) => {
      // A pressed button is drawn slightly smaller for a moment; its middle and its laid-out size do not change.
      const r = el.getBoundingClientRect(), pressed = el.tagName === 'BUTTON';
      if (r.width === 0 && r.height === 0) return;
      const at = pressed ? [r.x + r.width / 2, r.y + r.height / 2, el.offsetWidth, el.offsetHeight] : [r.x, r.y, r.width, r.height];
      const lines = (w.places[`${i} ${el.dataset.testid ?? el.textContent?.trim().slice(0, 24)}`] ??= []), now = at.map(Math.round).join(' ');
      if (lines.at(-1) !== now) lines.push(now);
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, parts);

export const placesSeen = (page: Page): Promise<Places> => page.evaluate(() => {
  const w = window as unknown as { places: Record<string, string[]>; stop: boolean };
  w.stop = true;
  return w.places;
});

export const moved = (seen: Places) => Object.entries(seen).filter(([, lines]) => lines.length !== 1);

/** Whether `first` and `last` can both be seen and used; when they cannot, scrolls `first` to the top (or to `block`) and looks
 * again. Do this before `watchPlaces`: the browser scrolls to a control it cannot see before using it, and that is not the page
 * moving. */
export const bothInView = async (page: Page, first: string, last: string, block: ScrollLogicalPosition = 'start'): Promise<boolean> => {
  const seen = () => page.evaluate((parts) => parts.every((part) => {
    const el = document.querySelector(part)!, r = el.getBoundingClientRect();
    return [r.top + 2, r.bottom - 2].every((y) => el.contains(document.elementFromPoint(r.left + Math.min(r.width / 2, 20), y)));
  }), [first, last]);
  if (await seen()) return true;
  await page.locator(first).evaluate((el, to) => el.scrollIntoView({ block: to }), block);
  await page.waitForTimeout(300);
  return seen();
};

/** For a page on which NOTHING may change while something opens over it. Stricter than `watchPlaces`, which names a part by its
 * number in the page: a list that empties and fills again gives its rows new numbers there, and a row that was away for ten
 * frames looks as if it had stood still. Here every element keeps one name from the first frame on. One that is taken away
 * adds 'gone', one that comes later begins with 'not there', and a control that is switched off says so. `scrollers` give how
 * far they are scrolled and how much there is to scroll. Read it with `stillSeen`; `moved` works on its `places`. */
export const watchStill = (page: Page, parts: string, scrollers: string) => page.evaluate(([wanted, scrolling]) => {
  const seen = { frames: 0, places: {} as Record<string, string[]>, stop: false };
  (window as unknown as { still: typeof seen }).still = seen;
  const names = new Map<Element, string>();
  const note = (el: Element, kind: string, now: string) => {
    let name = names.get(el);
    if (!name) {
      const words = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent?.trim().replace(/\s+/g, ' ').slice(0, 32) ?? '';
      name = `${kind}${el.tagName.toLowerCase()} ${words} #${names.size + 1}`;
      names.set(el, name);
      seen.places[name] = seen.frames ? ['not there'] : [];
    }
    const lines = seen.places[name];
    if (lines.at(-1) !== now) lines.push(now);
  };
  const scrolls = new Map<Element, string[]>();
  const tick = () => {
    if (seen.stop) return;
    const shown = new Set<Element>();
    for (const el of document.querySelectorAll<HTMLElement>(wanted)) {
      const r = el.getBoundingClientRect(), pressed = el.tagName === 'BUTTON';
      if (r.width === 0 && r.height === 0) continue;
      shown.add(el);
      // A pressed button is drawn slightly smaller for a moment; its middle and its laid-out size do not change.
      const at = pressed ? [r.x + r.width / 2, r.y + r.height / 2, el.offsetWidth, el.offsetHeight] : [r.x, r.y, r.width, r.height];
      note(el, '', at.map(Math.round).join(' ') + ((el as HTMLButtonElement).disabled ? ' off' : ''));
    }
    for (const el of names.keys()) if (!shown.has(el)) note(el, '', 'gone');
    for (const el of document.querySelectorAll<HTMLElement>(scrolling)) {
      let lines = scrolls.get(el);
      if (!lines) {
        lines = seen.frames ? ['not there'] : [];
        scrolls.set(el, lines);
        seen.places[`scroll of ${el.tagName.toLowerCase()} ${el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? ''} #${scrolls.size}`] = lines;
      }
      const at = `${Math.round(el.scrollTop)} ${Math.round(el.scrollLeft)}`, { overflowX, overflowY } = getComputedStyle(el);
      // Nobody can scroll a box with hidden overflow, so how far it would go is nothing a reader can see. Where it stands is.
      const now = overflowX === 'hidden' && overflowY === 'hidden' ? `${at}, hidden` : `${at} of ${el.scrollHeight} ${el.scrollWidth}`;
      if (lines.at(-1) !== now) lines.push(now);
    }
    seen.frames++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, [parts, scrollers] as const);

export const stillSeen = (page: Page): Promise<{ frames: number; places: Places }> => page.evaluate(() => {
  const w = window as unknown as { still: { frames: number; places: Record<string, string[]>; stop: boolean } };
  w.still.stop = true;
  return { frames: w.still.frames, places: w.still.places };
});
