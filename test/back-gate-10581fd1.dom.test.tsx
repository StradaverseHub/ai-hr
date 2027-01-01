/**
 * Board 10581fd1 (part 2) — A SCREEN WITH UNSAVED CHANGES HEARS THE BROWSER'S BACK BEFORE THE ROUTER (lib/back-gate.ts).
 *
 * jsdom calls capturing listeners first whatever the order they were added in, so that a browser does what this is for is measured in
 * test/leave-one-save-10581fd1.browser.test.tsx and on the real pages in test/leave-config-workspace-10581fd1-rendered.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const pressed = () => window.dispatchEvent(new PopStateEvent('popstate', { state: null, cancelable: false }));
afterEach(() => vi.restoreAllMocks());

describe('the Back gate', () => {
  it('is there before the application starts, once, and lets everything through while nobody holds it', async () => {
    const added = vi.spyOn(window, 'addEventListener');
    await import('@/instrumentation-client');
    const { listenBeforeTheRouter } = await import('@/lib/back-gate');
    listenBeforeTheRouter();
    expect(added.mock.calls.filter(([name]) => name === 'popstate').map(([, , capture]) => capture)).toEqual([true]);
    const router = vi.fn();
    window.addEventListener('popstate', router);
    pressed();
    window.removeEventListener('popstate', router);
    expect(router).toHaveBeenCalledTimes(1);
  });

  it('a screen that holds it can keep Back from the router, until it lets go', async () => {
    const { holdBack } = await import('@/lib/back-gate');
    const router = vi.fn();
    window.addEventListener('popstate', router);
    const [stops, looks] = [vi.fn((event: PopStateEvent) => event.stopImmediatePropagation()), vi.fn()];
    const letGo = [holdBack(stops), holdBack(looks)];
    pressed();
    expect([stops.mock.calls.length, looks.mock.calls.length, router.mock.calls.length]).toEqual([1, 1, 0]);
    letGo[0]!();
    pressed();
    expect([stops.mock.calls.length, looks.mock.calls.length, router.mock.calls.length]).toEqual([1, 2, 1]);
    letGo[1]!();
    pressed();
    window.removeEventListener('popstate', router);
    expect([looks.mock.calls.length, router.mock.calls.length]).toEqual([2, 2]);
  });
});
