/**
 * Board 86f2a191 — A REAL MOUSE THAT CAN BE HELD (`commands.heldMouse`). userEvent.dragAndDrop presses, moves and lets go in one go; on a
 * slow machine the button went up before the page had drawn the last moves, and the row landed one place short (gate 53300621191). With
 * this a test lets go when the page shows the row where it is to land, as a person does. It runs in Node (vitest.browser.config.ts).
 */
import type { BrowserCommand } from 'vitest/node';

/** `take`: press on `from` and move to `over` in twenty steps. Both are selectors of a locator. */
export type HeldMouseRequest = { do: 'take'; from: string; over: string } | { do: 'letGo' };

export const heldMouse: BrowserCommand<[request: HeldMouseRequest], void> = async ({ iframe, page }, request) => {
  if (request.do === 'letGo') return page.mouse.up();
  const middle = async (selector: string) => {
    const box = await iframe.locator(selector).boundingBox({ timeout: 10_000 });
    if (!box) throw new Error(`Not on the page: ${selector}`);
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  const from = await middle(request.from), over = await middle(request.over);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...over, { steps: 20 });
};

declare module 'vitest/browser' {
  interface BrowserCommands {
    heldMouse: (request: HeldMouseRequest) => Promise<void>;
  }
}
