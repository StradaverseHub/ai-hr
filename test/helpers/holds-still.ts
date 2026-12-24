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

/** Whether `first` and `last` can both be seen and used; when they cannot, scrolls `first` to the top and looks again. Do this
 * before `watchPlaces`: the browser scrolls to a control it cannot see before using it, and that is not the page moving. */
export const bothInView = async (page: Page, first: string, last: string): Promise<boolean> => {
  const seen = () => page.evaluate((parts) => parts.every((part) => {
    const el = document.querySelector(part)!, r = el.getBoundingClientRect();
    return [r.top + 2, r.bottom - 2].every((y) => el.contains(document.elementFromPoint(r.left + Math.min(r.width / 2, 20), y)));
  }), [first, last]);
  if (await seen()) return true;
  await page.locator(first).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  return seen();
};
