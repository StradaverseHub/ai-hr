/**
 * Board 10581fd1 — Next's router as far as the history goes (next/dist/client/components/app-router.js), for a page of its own
 * (test/helpers/leave-back-page.tsx), where it stands in for next/navigation:
 *
 *   · every entry carries the router's own state, and one without it is loaded anew when HR comes back to it;
 *   · a change of the address by a screen is followed, unless it brings that state along;
 *   · after every drawing the entry the browser is on is written again, with the drawn address and nothing but the router's state;
 *   · after Back the screen that is there stays until the server has answered with the other one (`answers`), and a move of the router
 *     or a change of the address in between drops that answer.
 *
 * The real router is in test/leave-config-workspace-10581fd1-rendered.test.ts.
 */
import { useMemo, useSyncExternalStore } from 'react';

const own = { push: window.history.pushState.bind(window.history), replace: window.history.replaceState.bind(window.history) };
const here = () => window.location.pathname + window.location.search + window.location.hash;
const stateOf = (href: string) => ({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: href });
let drawn = here();
const listeners = new Set<() => void>();
function draw(href: string) {
  drawn = href;
  listeners.forEach((listener) => listener());
}
/** Back and Forward are drawn after so many milliseconds. */
export const answers = { after: 0 };
let turn = 0;
/** What the router does after each drawing. */
export const writeEntry = () => own.replace(stateOf(drawn), '', drawn);

export function startRouter() {
  own.replace({ ...(window.history.state as object | null), ...stateOf(drawn) }, '', drawn);
  for (const how of ['push', 'replace'] as const) {
    window.history[`${how}State`] = (data: unknown, unused: string, url?: string | URL | null) => {
      if ((data as { __NA?: boolean } | null)?.__NA) return own[how](data, unused, url);
      own[how]({ ...(data as object | null), ...stateOf(drawn) }, unused, url);
      if (!url) return;
      turn++;
      draw(here());
    };
  }
  window.addEventListener('popstate', (event) => {
    if (!event.state) return;
    if (!(event.state as { __NA?: boolean }).__NA) return window.location.reload();
    const [mine, to] = [++turn, here()];
    if (!answers.after) return draw(to);
    setTimeout(() => {
      if (mine !== turn) return;
      draw(to);
      writeEntry();
    }, answers.after);
  });
}

const router = {
  push: (href: string) => {
    turn++;
    setTimeout(() => {
      if (here() !== href) own.push(stateOf(href), '', href);
      draw(href);
    }, 5);
  },
  refresh: () => void setTimeout(writeEntry, 5),
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const useDrawn = () => useSyncExternalStore(subscribe, () => drawn);
export const useRouter = () => router;
export const usePathname = () => new URL(useDrawn(), window.location.origin).pathname;
export function useSearchParams() {
  const { search } = new URL(useDrawn(), window.location.origin);
  return useMemo(() => new URLSearchParams(search), [search]);
}
