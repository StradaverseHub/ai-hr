/**
 * `useSearchParams` as Next keeps it for a screen whose address is its state (ef42c78b): it follows
 * window.history.pushState / replaceState and the browser's own Back, without a server draw. For component tests, which run
 * without Next's router:
 *
 *   vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
 *   beforeEach(() => openAddress('/admin/…?leaveType=…'));
 */
import { act } from '@testing-library/react';
import { useMemo, useSyncExternalStore } from 'react';
import { vi } from 'vitest';
import { listenBeforeTheRouter } from '../../lib/back-gate';
import './navigation-api';

const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
for (const name of ['pushState', 'replaceState'] as const) {
  const own = window.history[name].bind(window.history);
  window.history[name] = (...args: Parameters<History['pushState']>) => {
    own(...args);
    tell();
  };
}
// As in the app (instrumentation-client.ts): a screen that holds Back is asked before the router, which listens from the start.
listenBeforeTheRouter();
window.addEventListener('popstate', tell);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
export const navigation = {
  useRouter: () => router,
  usePathname: () => useSyncExternalStore(subscribe, () => window.location.pathname),
  useSearchParams: () => {
    const search = useSyncExternalStore(subscribe, () => window.location.search);
    return useMemo(() => new URLSearchParams(search), [search]);
  },
};
/** Starts at an address, as a link or a refresh would, with a fresh router. Once in the history: Safari takes 100 changes in 10 seconds. */
export function openAddress(href: string, state: unknown = null) {
  act(() => window.history.replaceState(state, '', href));
  for (const f of Object.values(router)) f.mockReset();
}
/** The address now, without the leave type every one of them has. */
export function addressNow(): Record<string, string | string[]> {
  const params = new URLSearchParams(window.location.search);
  params.delete('leaveType');
  return Object.fromEntries([...new Set(params.keys())].map((k) => [k, params.getAll(k).length > 1 ? params.getAll(k) : params.get(k)!]));
}
