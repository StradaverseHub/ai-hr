/**
 * Setup for the `dom` project only (see vitest.config.ts). Deliberately NOT test/env.ts: a component test
 * needs no database URL and no env bootstrap, and giving it one would invite a DOM test to reach for a
 * connection it should not have.
 *
 * Unmounting between tests is not optional here. Testing Library renders into a container appended to
 * document.body, and jsdom keeps ONE document for every test in a file — so without cleanup the second
 * test in a file queries a DOM that still contains the first test's markup, and getByRole starts failing
 * with "found multiple elements" for reasons that have nothing to do with the component under test.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { installFakeTestClockFromEnv } from './fake-clock';
// Board 0364a272: a test's read of messages/<locale>.json sees names filled, as every production reader does.
import './stubs/filled-catalog-reads';

// Opt-in clock sweep (AIHR_TEST_FAKE_TODAY); a no-op when unset. See test/fake-clock.ts.
installFakeTestClockFromEnv();

/**
 * jsdom implements no layout, so it ships NO Element.prototype.scrollIntoView at all — not a stub, the
 * method is simply absent. Any component that keeps an active option in view calls it in an effect, so the
 * first DOM test to open one dies with "scrollIntoView is not a function" from inside React's commit phase,
 * pointing at the component rather than at the environment. components/ui/combobox.tsx does exactly this
 * (and has since long before the test that first tripped over it), so the gap belongs here, once.
 *
 * A no-op is the honest stub: there is no layout to scroll and nothing to assert about a scroll that cannot
 * happen. The BEHAVIOUR is pinned by source assertion instead — see test/leave-type-workspace.test.ts, which
 * checks the call and its dependency list are still there. Do not "improve" this into a spy that tests
 * assert on; that would test jsdom, not the product.
 */
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}

/**
 * The REAL setTimeout, captured before any test can install fake timers (vi.useFakeTimers replaces the global,
 * not this reference). Used only to let one macrotask pass after cleanup — see below.
 */
const realSetTimeout = globalThis.setTimeout;

/**
 * After unmounting, let one real macrotask pass before the next test (or the file's teardown) runs.
 *
 * Radix FocusScope (every Dialog, AlertDialog, Popover and Sheet) restores focus on unmount from a
 * setTimeout(…, 0) that builds a CustomEvent and dispatches it on the old container. When that unmount is the
 * cleanup of a file's LAST test, the worker can tear the jsdom environment down before the timer fires; the
 * timer then runs against a different realm and throws "Failed to execute 'dispatchEvent' on 'EventTarget':
 * parameter 1 is not of type 'Event'" as an unhandled error. Every test passes, yet Vitest fails the shard
 * (full gate 47431951732, test/r299-leave-credit-dialogs.dom.test.tsx). Timers are first in, first out, so
 * waiting one real zero-delay timer here runs the Radix one while its document is still alive. A test that
 * installed fake timers scheduled Radix's timer on the fake clock, which never fires once it is uninstalled,
 * so the real wait cannot hang on it.
 */
afterEach(async () => {
  cleanup();
  await new Promise<void>((resolve) => realSetTimeout(resolve, 0));
});
