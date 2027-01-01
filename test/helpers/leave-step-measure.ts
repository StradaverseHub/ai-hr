/**
 * Board 10581fd1 — how long the steps of a leave type take to open in a real browser, and what they hold in memory. The same measure ran on
 * the pages as they were before the steps became one screen (throwaway branch), so the two can be compared. Times are of a development
 * server on a hosted runner: they compare one arrangement with the other and say nothing about an installation.
 */
import type { CDPSession, Page } from 'playwright';

/** Milliseconds on the page's own clock at which the step is on the screen and React answers in every control of it. */
const readyAt = async (page: Page, item: string): Promise<number> => {
  const done = await page.waitForFunction((step) => {
    if (document.querySelector('[data-testid="step-progress"] li[data-state="current"]')?.getAttribute('data-step') !== step || document.querySelector('.route-loading')) return false;
    const controls = [...document.querySelectorAll('[data-testid="leave-type-scroll-body"]:not([hidden]) :is(button, input:not([type="hidden"]), select, textarea)')];
    return controls.length > 3 && controls.every((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber'))) && Math.round(performance.now());
  }, item, { polling: 'raf' });
  return (await done.jsonValue()) as number;
};
const heapMb = async (devtools: CDPSession) => {
  await devtools.send('HeapProfiler.collectGarbage');
  const { usedSize } = await devtools.send('Runtime.getHeapUsage');
  return Math.round(usedSize / 1024 / 102.4) / 10;
};

export type LeaveStepMeasure = {
  /** One step alone, opened by its address: the best of three after it was compiled. */
  opened: Record<string, { ms: number; htmlKb: number; heapMb: number }>;
  /** From step to step in the bar, in this order. */
  moves: [string, number][];
  /** After those moves. */
  after: { heapMb: number; elements: number };
};
export async function measureLeaveSteps(page: Page, steps: readonly { item: string; href: string }[], visit: (href: string) => Promise<unknown>): Promise<LeaveStepMeasure> {
  const devtools = await page.context().newCDPSession(page);
  const opened: LeaveStepMeasure['opened'] = {};
  for (const { item, href } of steps) {
    const times: number[] = [];
    for (let n = 0; n < 4; n++) {
      await visit(href);
      times.push(await readyAt(page, item));
      await page.waitForLoadState('networkidle');
    }
    const htmlKb = await page.evaluate(() => Math.round((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).decodedBodySize / 1024));
    opened[item] = { ms: Math.min(...times.slice(1)), htmlKb, heapMb: await heapMb(devtools) };
  }
  await visit(steps[0]!.href);
  await readyAt(page, steps[0]!.item);
  await page.waitForLoadState('networkidle');
  const moves: LeaveStepMeasure['moves'] = [];
  // Every step for the first time, then two of them again.
  for (const { item } of [...steps.slice(1), steps[0]!, steps.at(-1)!]) {
    const started = await page.evaluate(() => performance.now());
    await page.locator(`[data-testid="step-progress"] li[data-step="${item}"] a`).click();
    moves.push([item, Math.round((await readyAt(page, item)) - started)]);
    await page.waitForLoadState('networkidle');
  }
  return { opened, moves, after: { heapMb: await heapMb(devtools), elements: await page.evaluate(() => document.querySelectorAll('main *').length) } };
}
