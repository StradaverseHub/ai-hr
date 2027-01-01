'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { LEAVE_TYPE_PARAM, LEAVE_VIEW_PARAM } from '@/lib/leave-configuration-tabs';
import { UNSAVED_GUARD_IGNORE_SELECTOR } from '@/lib/unsaved-changes';
import { LeaveTypeUnsavedContext, type LeaveTypeUnsavedReporter } from './leave-type-unsaved';
import { ConfirmDialog } from './ui/confirm-submit';

/** `stays`: the answer opens something on this screen (the Duplicate prompt), so the edits are still here to guard. */
type Pending = { go: () => void; stays?: boolean };

/** Marks the spare history entry this guard adds (see `useBackGuard`). */
export const UNSAVED_GUARD_MARK = '__aihrLeaveTypeUnsaved';

/**
 * a32e894e revision 4 — THE UNSAVED-CHANGES GUARD OF A LEAVE TYPE'S SCREEN (5bd47b9c stage 1's guard, which was part of
 * the workspace with the list beside it; that list is a page of its own now).
 *
 * It wraps the whole screen: the two ways back (the list, and Leave Settings), the step bar and the panel. While the panel reports
 * unsaved changes, everything that would throw them away asks "Leave without saving?" first, and Stay keeps them:
 *   · a link inside the app (a way back, a step, the side menu): caught at the click, because a client navigation never
 *     fires beforeunload. A link to a place on this same page (`data-leave-section`) is let through: it scrolls there and
 *     loses nothing. So is one that says it only changes what the page lists (`data-unsaved-guard`);
 *   · the browser's Back button (`useBackGuard`);
 *   · a control that opens another leave type (`useAskBeforeLeavingLeaveType`; none stands on this screen since 10581fd1);
 *   · closing or reloading the tab: the browser's own warning.
 *
 * `browserBack={false}` is for Entitlement Table (10581fd1 revision 4). That step keeps the filter, the page and the open panel of
 * its employee list in the address, so Back there is mostly a step inside the page that loses nothing. It is not asked about.
 */
export function LeaveTypeUnsavedGuard({ browserBack = true, children }: { browserBack?: boolean; children: ReactNode }) {
  const t = useTranslations('admin.leave');
  /** Per part of the screen that reports (components/leave-type-unsaved.tsx). */
  const [unsaved, setUnsaved] = useState<Record<string, number>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const hasUnsaved = Object.values(unsaved).some((n) => n > 0);
  const unsavedNow = useRef(false);
  useEffect(() => { unsavedNow.current = hasUnsaved; }, [hasUnsaved]);
  // Set once the administrator has answered "Leave without saving", so nothing asks a second time.
  const leaving = useRef(false);

  const report = useCallback((key: string, changed: number) => {
    setUnsaved((prev) => ((prev[key] ?? 0) === changed ? prev : { ...prev, [key]: changed }));
  }, []);
  const ask = useCallback((go: () => void) => {
    if (unsavedNow.current && !leaving.current) setPending({ go, stays: true });
    else go();
  }, []);
  const reporter = useMemo<LeaveTypeUnsavedReporter>(() => ({ report, ask }), [report, ask]);

  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download') || anchor.closest(UNSAVED_GUARD_IGNORE_SELECTOR)) return;
      const place = anchor.getAttribute('data-leave-section');
      if (place && document.querySelector(`[id^="section-${CSS.escape(place)}-"]`)) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      const href = url.pathname + url.search + url.hash;
      // A full navigation: the edits are being left behind on purpose.
      setPending({ go: () => window.location.assign(href) });
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [hasUnsaved]);

  useBackGuard(browserBack, hasUnsaved, unsavedNow, leaving, setPending);

  return (
    <LeaveTypeUnsavedContext.Provider value={reporter}>
      {children}
      {/* Stay keeps the edits where they are; Leave goes on without them. */}
      {pending ? (
        <ConfirmDialog
          variant="default"
          title={t('workspaceLeaveUnsavedTitle')}
          description={t('workspaceLeaveUnsavedDescription')}
          confirmLabel={t('workspaceLeaveUnsavedLeave')}
          cancelLabel={t('workspaceLeaveUnsavedStay')}
          onConfirm={() => {
            if (!pending.stays) leaving.current = true;
            pending.go();
          }}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </LeaveTypeUnsavedContext.Provider>
  );
}

/** Which screen an address shows: a message or a section to open does not make it another one. */
function screenOf(href: string): string {
  const url = new URL(href);
  return [url.pathname, url.searchParams.get(LEAVE_TYPE_PARAM), url.searchParams.get(LEAVE_VIEW_PARAM)].join('|');
}

/**
 * THE BROWSER'S BACK BUTTON. A page cannot refuse it: when `popstate` fires the address has already moved. So the first
 * unsaved change adds one spare entry for the same address, and Back then only leaves the spare one. This listener puts it
 * back and asks; "Leave" goes back past both. When nothing is unsaved any more, Back passes the spare entry by itself.
 *
 * The listener runs in the capture phase and stops the event, so the router never sees a step that does not change the
 * page. The spare entry carries the router's own state (copied), which is how the router knows a history entry as its own.
 */
function useBackGuard(
  on: boolean,
  hasUnsaved: boolean,
  unsavedNow: { current: boolean },
  leaving: { current: boolean },
  setPending: (next: Pending) => void,
) {
  const spare = useRef<{ href: string; state: unknown } | null>(null);

  useEffect(() => {
    if (!on) return;
    const marked = (state: unknown) => typeof state === 'object' && state !== null && UNSAVED_GUARD_MARK in state;
    // Reloaded on the spare entry: it is still the one to pass by.
    if (marked(window.history.state)) spare.current = { href: window.location.href, state: window.history.state };
    const onPopState = (event: PopStateEvent) => {
      if (leaving.current || !spare.current || marked(event.state)) return;
      const samePage = screenOf(window.location.href) === screenOf(spare.current.href);
      if (unsavedNow.current) {
        event.stopImmediatePropagation();
        window.history.pushState(spare.current.state, '', spare.current.href);
        setPending({ go: () => window.history.go(samePage ? -2 : -1) });
        return;
      }
      spare.current = null;
      if (samePage) {
        event.stopImmediatePropagation();
        window.history.back();
      }
    };
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, [on, unsavedNow, leaving, setPending]);

  useEffect(() => {
    if (!on || !hasUnsaved || spare.current) return;
    const state = { ...(window.history.state ?? {}), [UNSAVED_GUARD_MARK]: true };
    spare.current = { href: window.location.href, state };
    window.history.pushState(state, '', window.location.href);
  }, [on, hasUnsaved]);
}
