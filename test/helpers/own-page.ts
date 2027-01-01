/**
 * Board 10581fd1 — A PAGE OF ITS OWN FOR A BROWSER TEST, in the engine the test runs in (`commands.ownPage`).
 *
 * A browser test lives in a frame of Vitest's page. Leaving a document would take the test with it, and the history it sees is the
 * frame's. So for what HR meets at the end of a document this opens a second page, with a history of its own, on the same server: its
 * addresses under /admin/ are one small document that loads `script`, and http://elsewhere.test is another site.
 *
 * Each request answers with what is there once nothing moves any more. The browser's own question before leaving is counted, and
 * answered with Stay. It runs in Node (vitest.browser.config.ts).
 */
import type { BrowserCommand, BrowserCommandContext } from 'vitest/node';

export type OwnPageRequest =
  /** `without`: what this browser is to lack, as an older one or an iPhone does. `navigation` stands in for next/navigation. `first`: in
   *  a tab where nothing was before; else an empty page was, as Playwright opens one. */
  | { do: 'open'; at: string; script: string; navigation: string; without?: ('navigation' | 'beforeunload')[]; first?: boolean }
  | { do: 'press'; name: string }
  | { do: 'type'; field: string; text: string }
  | { do: 'back' | 'forward' | 'look' }
  | { do: 'close' }
  /** HR confirms the browser's own question here. */
  | { do: 'reload' }
  | { do: 'run'; script: string };

export type OwnPageSeen = {
  /** The address; without the site when it is the application's. */
  at: string;
  /** What the page says it draws (`data-drawn`). */
  drawn: string;
  values: Record<string, string>;
  /** The titles of the questions that are open. */
  asked: string[];
  /** How often the browser asked in its own words since the page was opened. */
  native: number;
  length: number;
  /** The entries the browser names, and which one it is on. Null without the Navigation API. */
  entries: string[] | null;
  index: number | null;
};

const ELSEWHERE = 'http://elsewhere.test';
type Own = { page: BrowserCommandContext['page']; native: number; accepts: boolean };
const pages = new Map<string, Own>();

const html = (body: string, script = '') => ({
  contentType: 'text/html',
  headers: { 'cache-control': 'no-store' },
  body: `<!doctype html><meta charset="utf-8"><title>Fictional</title>${script}<body>${body}</body>`,
});

async function seen({ page, native }: Own): Promise<OwnPageSeen | null> {
  const there = await page.evaluate(() => {
    const drawn = document.querySelector('[data-drawn]')?.getAttribute('data-drawn');
    if (!drawn) return null;
    const here = (url: string | null) => (url ?? '').replace(location.origin, '');
    const api = (window as unknown as { navigation?: { entries: () => { url: string | null }[]; currentEntry: { index: number } } }).navigation;
    return {
      at: location.hostname === 'elsewhere.test' ? location.href : here(location.href),
      drawn,
      values: Object.fromEntries([...document.querySelectorAll('input')].map((input) => [input.name, input.value])),
      asked: [...document.querySelectorAll('[role="alertdialog"]')].map((box) => box.querySelector('h2')?.textContent ?? ''),
      length: history.length,
      entries: api ? api.entries().map((entry) => here(entry.url)) : null,
      index: api ? api.currentEntry.index : null,
    };
  });
  return there && { ...there, native };
}
/** What is there once it has been the same for a fifth of a second. */
async function settled(own: Own): Promise<OwnPageSeen> {
  let last = '';
  let same = 0;
  let what: OwnPageSeen | null = null;
  for (const until = Date.now() + 25_000; Date.now() < until; ) {
    await own.page.waitForTimeout(40);
    what = await seen(own).catch(() => null);
    const now = JSON.stringify(what);
    same = what && now === last ? same + 1 : 0;
    last = now;
    if (what && same >= 5) return what;
  }
  throw new Error(`The page did not come to rest: ${last}`);
}

async function open(context: BrowserCommandContext, request: Extract<OwnPageRequest, { do: 'open' }>): Promise<Own> {
  const origin = new URL(context.page.url()).origin;
  let page = await context.context.newPage();
  if (request.first) {
    const opener = page;
    [page] = await Promise.all([context.context.waitForEvent('page'), opener.evaluate(() => void window.open(''))]);
    await opener.close();
  }
  const own: Own = { page, native: 0, accepts: false };
  page.on('dialog', (dialog) => {
    if (own.accepts) return void dialog.accept().catch(() => {});
    own.native++;
    void dialog.dismiss().catch(() => {});
  });
  // Before everything else on the page: its own listener comes first, and a browser without the question never calls the others.
  if (request.without?.includes('beforeunload')) await page.addInitScript(() => window.addEventListener('beforeunload', (event) => event.stopImmediatePropagation(), true));
  if (request.without?.includes('navigation')) await page.addInitScript(() => Object.defineProperty(window, 'navigation', { value: undefined }));
  await page.route(`${origin}/admin/**`, (route) =>
    route.fulfill(
      html(
        `<div id="root"></div><script type="module" src="${request.script}"></script>`,
        // What Vitest gives a test's own frame.
        '<script>globalThis.process ??= { env: { NODE_ENV: "test" } }; globalThis.__vitest_browser_runner__ ??= { wrapDynamicImport: (load) => load() };</script>',
      ),
    ),
  );
  await page.route(/\/next_navigation\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: `import * as navigation from ${JSON.stringify(request.navigation)};\nexport * from ${JSON.stringify(request.navigation)};\nexport default navigation;` }),
  );
  await page.route(`${ELSEWHERE}/**`, (route) => route.fulfill(html(`<main data-drawn="elsewhere">${new URL(route.request().url()).searchParams.get('links')?.split(' ').map((at, i) => `<a href="${origin}${decodeURIComponent(at)}">Link ${i + 1}</a>`).join(' ') ?? ''}</main>`)));
  await page.goto(request.at.startsWith('/') ? origin + request.at : request.at);
  return own;
}

export const ownPage: BrowserCommand<[request: OwnPageRequest], OwnPageSeen | null> = async (context, request) => {
  const held = pages.get(context.sessionId);
  if (request.do === 'close' || request.do === 'open') {
    pages.delete(context.sessionId);
    await held?.page.close({ runBeforeUnload: false });
    if (request.do === 'close') return null;
    const own = await open(context, request);
    pages.set(context.sessionId, own);
    return settled(own);
  }
  if (!held) throw new Error('No page of its own is open');
  const { page } = held;
  if (request.do === 'press') await page.locator('a, button').filter({ hasText: new RegExp(`^${request.name}$`) }).click({ noWaitAfter: true, timeout: 10_000 });
  else if (request.do === 'type') await page.locator(`input[name="${request.field}"]`).fill(request.text, { timeout: 10_000 });
  // Neither waits for the browser: it may not get there, which is what is being tested.
  else if (request.do === 'back') void page.goBack({ waitUntil: 'commit', timeout: 3_000 }).catch(() => {});
  else if (request.do === 'forward') void page.goForward({ waitUntil: 'commit', timeout: 3_000 }).catch(() => {});
  else if (request.do === 'run') await page.evaluate(request.script);
  else if (request.do === 'reload') {
    held.accepts = true;
    await page.reload({ waitUntil: 'load' });
    held.accepts = false;
  }
  return settled(held);
};

declare module 'vitest/browser' {
  interface BrowserCommands {
    ownPage: (request: OwnPageRequest) => Promise<OwnPageSeen | null>;
  }
}
