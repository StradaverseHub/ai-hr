/**
 * The Navigation API for jsdom, which has none; every current browser does (Chrome 102, Firefox 147, Safari 26.2). As much of it as
 * lib/back-gate.ts asks. Without it a leave type's screen does what it does in an older browser, which
 * test/leave-type-back-10581fd1.browser.test.tsx shows in three engines; that test also holds the browsers' own.
 */
type JsdomEntry = object;
type JsdomHistory = { _entries: JsdomEntry[]; _currentIndex: number };

if (!('navigation' in window)) {
  const kept = (globalThis as unknown as { jsdom: { window: { _sessionHistory: JsdomHistory } } }).jsdom.window._sessionHistory;
  const keys = new WeakMap<JsdomEntry, string>();
  let last = 0;
  const entries = () =>
    kept._entries.map((entry, index) => {
      if (!keys.has(entry)) keys.set(entry, `entry-${++last}`);
      // jsdom never leaves its document.
      return { key: keys.get(entry)!, index, sameDocument: true };
    });
  const currentEntry = () => entries()[kept._currentIndex]!;
  Object.defineProperty(window, 'navigation', {
    configurable: true,
    value: {
      get currentEntry() {
        return currentEntry();
      },
      activation: { navigationType: 'push' },
      entries,
      traverseTo: (key: string) => {
        const to = entries().find((entry) => entry.key === key);
        const moved = to ? Promise.resolve(to) : Promise.reject(new Error('no such entry'));
        const steps = to ? to.index - kept._currentIndex : 0;
        if (steps) window.history.go(steps);
        return { committed: moved, finished: moved };
      },
    },
  });
}
