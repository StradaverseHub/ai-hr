'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { leaveTypeStepOfAddress } from '@/lib/leave-configuration-tabs';
import { UNSAVED_GUARD_IGNORE_SELECTOR } from '@/lib/unsaved-changes';
import { LeaveTypeUnsavedContext, NEW_TABLE_DRAFT, OPEN_TABLE, type LeaveTypeUnsavedReporter, type SaveLeaveType } from './leave-type-unsaved';
import { ConfirmDialog } from './ui/confirm-submit';

/** What going there would lose: everything unsaved (it leaves the screen), or what is open on the Entitlement Table step. */
type Loses = 'all' | 'table' | 'draft';
/** `stays`: the answer opens something on this screen, so what is unsaved is still here to guard. */
type Pending = { go: () => void; loses: Loses; stays?: boolean };

/** The parameter that opens an entitlement table for editing. */
const EDIT_PARAM = 'editTemplate';

/**
 * a32e894e revision 4 — THE UNSAVED-CHANGES GUARD OF A LEAVE TYPE'S SCREEN (5bd47b9c stage 1's guard, which was part of
 * the workspace with the list beside it; that list is a page of its own now).
 *
 * It wraps the whole screen: the two ways back (the list, and Leave Settings), the step bar and the steps. While something is not
 * saved, everything that would throw it away asks first, and Stay keeps it:
 *   · a link inside the app (a way back, the side menu): caught at the click, because a client navigation never
 *     fires beforeunload. One that says it only changes what the page lists (`data-unsaved-guard`) is let through;
 *   · the browser's Back button (`useBackGuard`);
 *   · a control that opens another leave type (`useAskBeforeLeavingLeaveType`; none stands on this screen since 10581fd1);
 *   · closing or reloading the tab: the browser's own warning.
 *
 * 10581fd1 (part 2) — THE STEPS ARE ONE SCREEN, and every opened step keeps what was typed, so going from one step to another, or to
 * a place on one, is not leaving and is not asked about. Two moves inside the screen do lose something: opening another entitlement
 * table for editing, or none, closes the one that is open, and takes the place of the draft of a new table.
 *
 * SAVE STANDS IN THE QUESTION TOO: it is the one Save of the bar, with its own questions, and only a Save that went through leaves.
 * Refused, HR stays and the bar says why. The draft of a new table is no part of it (only Review and Create writes it), so after a
 * Save it is asked about by itself.
 */
export function LeaveTypeUnsavedGuard({ name, children }: { name?: string; children: ReactNode }) {
  const t = useTranslations('admin.leave');
  const router = useRouter();
  /** Per part of the screen that reports (components/leave-type-unsaved.tsx). */
  const [unsaved, setUnsaved] = useState<Record<string, number>>({});
  const [saves, setSaves] = useState<{ save: SaveLeaveType | null; steps: string }>({ save: null, steps: '' });
  const [pending, setPending] = useState<Pending | null>(null);
  const holds = (key: string) => (unsaved[key] ?? 0) > 0;
  const draft = holds(NEW_TABLE_DRAFT);
  const cards = Object.keys(unsaved).some((key) => key !== NEW_TABLE_DRAFT && holds(key));
  const hasUnsaved = cards || draft;
  const now = useRef({ hasUnsaved, draft, unsaved });
  useEffect(() => {
    now.current = { hasUnsaved, draft, unsaved };
  }, [hasUnsaved, draft, unsaved]);
  const holdsNow = useCallback((key?: string) => (key === undefined ? now.current.hasUnsaved : (now.current.unsaved[key] ?? 0) > 0), []);
  // Set once HR has answered, so nothing asks a second time on the way out.
  const leaving = useRef(false);
  /** Where the focus was when the question appeared: Stay gives it back. */
  const from = useRef<HTMLElement | null>(null);
  const question = useCallback((next: Pending) => {
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPending(next);
  }, []);

  const report = useCallback((key: string, changed: number) => {
    setUnsaved((prev) => ((prev[key] ?? 0) === changed ? prev : { ...prev, [key]: changed }));
  }, []);
  const ask = useCallback((go: () => void) => {
    if (now.current.hasUnsaved && !leaving.current) question({ go, loses: 'all', stays: true });
    else go();
  }, [question]);
  const savesWith = useCallback((save: SaveLeaveType | null, steps: string) => setSaves({ save, steps }), []);

  const entry = useLastEntry();
  /** What going to `url` would lose, or null when it loses nothing. */
  const loses = useCallback(
    (url: URL): Loses | null => {
      if (!now.current.hasUnsaved) return null;
      const from = leaveTypeStepOfAddress(new URL(entry.current.href));
      const to = leaveTypeStepOfAddress(url);
      if (!from || !to || from.leaveTypeId !== to.leaveTypeId) return 'all';
      // The other steps do not name a table, and leave the one that is open as it is.
      if (to.view !== 'tables' || (url.searchParams.get(EDIT_PARAM) ?? '') === entry.current.editing) return null;
      return holdsNow(OPEN_TABLE) ? 'table' : holdsNow(NEW_TABLE_DRAFT) && url.searchParams.get(EDIT_PARAM) ? 'draft' : null;
    },
    [entry, holdsNow],
  );
  const askFor = useCallback((href: string, go: () => void) => {
    const lost = leaving.current ? null : loses(new URL(href, window.location.href));
    if (lost) question({ go, loses: lost, stays: true });
    else go();
    return !lost;
  }, [loses, question]);
  const reporter = useMemo<LeaveTypeUnsavedReporter>(() => ({ report, ask, askFor, savesWith, holds: holdsNow }), [report, ask, askFor, savesWith, holdsNow]);

  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event: MouseEvent) => {
      if (leaving.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download') || anchor.closest(UNSAVED_GUARD_IGNORE_SELECTOR)) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      const lost = loses(url);
      if (!lost) return;
      event.preventDefault();
      event.stopPropagation();
      const href = url.pathname + url.search + url.hash;
      // Off this screen a full navigation: the edits are being left behind on purpose.
      question({ go: () => (lost === 'all' ? window.location.assign(href) : router.push(href, url.hash ? undefined : { scroll: false })), loses: lost });
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [hasUnsaved, loses, question, router]);

  useBackGuard(entry, loses, leaving, question);

  /** Goes on without what is unsaved. The answer counts for this one move: a page that is still here afterwards asks again. */
  const leave = (next: Pending) => {
    setPending(null);
    if (!next.stays) {
      leaving.current = true;
      setTimeout(() => {
        leaving.current = false;
      }, 1_000);
    }
    next.go();
  };
  const saveThenLeave = async (next: Pending) => {
    setPending(null);
    if (!(await saves.save?.())) return;
    if (now.current.draft && next.loses === 'all') setPending(next);
    else leave(next);
  };

  /** The question, in the words of what would be lost. */
  const words = (next: Pending) => {
    if (next.loses === 'table') return { title: t('workspaceCloseTableTitle'), description: t('workspaceCloseTableDescription'), leave: t('workspaceCloseTableLeave') };
    if (next.loses === 'draft') return { title: t('workspaceDropDraftTitle'), description: t('workspaceDropDraftDescription'), leave: t('workspaceDropDraftLeave') };
    const leaveWords = t('workspaceLeaveUnsavedLeave');
    if (!cards) return { title: t('workspaceLeaveUnsavedTitle'), description: t('workspaceLeaveDraftDescription'), leave: leaveWords };
    if (!saves.save || !saves.steps) return { title: t('workspaceLeaveUnsavedTitle'), description: t('workspaceLeaveUnsavedDescription'), leave: leaveWords };
    return {
      title: name ? t('workspaceSaveFirstTitle', { name }) : t('workspaceLeaveUnsavedTitle'),
      description: t(draft ? 'workspaceSaveFirstDescriptionDraft' : 'workspaceSaveFirstDescription', { steps: saves.steps }),
      leave: leaveWords,
    };
  };
  const asks = pending && words(pending);
  const canSave = saves.save !== null && (pending?.loses === 'table' || (pending?.loses === 'all' && cards));

  return (
    <LeaveTypeUnsavedContext.Provider value={reporter}>
      {children}
      {/* Stay keeps everything where it is; the second goes on without it; Save goes on once it is saved. */}
      {pending && asks ? (
        <ConfirmDialog
          variant="default"
          title={asks.title}
          description={asks.description}
          cancelLabel={t('workspaceLeaveUnsavedStay')}
          alternative={canSave ? { label: asks.leave, onChoose: () => leave(pending) } : undefined}
          confirmLabel={canSave ? t('save') : asks.leave}
          onConfirm={() => (canSave ? void saveThenLeave(pending) : leave(pending))}
          onCancel={() => setPending((next) => (next === pending ? null : next))}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            from.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </LeaveTypeUnsavedContext.Provider>
  );
}

type Entry = { href: string; state: unknown; /** The table open for editing on the Entitlement Table step, '' for none. */ editing: string };

/**
 * The history entry HR is on, as it was before a Back moved off it. The router changes the address without an event, so it is read
 * whenever the address was drawn anew; its own state is kept with it, which is how the router knows an entry as its own.
 */
function useLastEntry(): { readonly current: Entry } {
  const pathname = usePathname();
  const params = useSearchParams();
  const entry = useRef<Entry>({ href: 'http://in-app.invalid/', state: null, editing: '' });
  useEffect(() => {
    const url = new URL(window.location.href);
    const at = leaveTypeStepOfAddress(url);
    entry.current = {
      href: url.href,
      state: window.history.state ?? entry.current.state,
      // Another step's address does not name the table that is still open on its own.
      editing: at?.view === 'tables' ? (url.searchParams.get(EDIT_PARAM) ?? '') : entry.current.editing,
    };
  }, [pathname, params]);
  return entry;
}

/**
 * THE BROWSER'S BACK BUTTON. A page cannot refuse it: when `popstate` fires the address has already moved. So this listener puts the
 * entry HR was on back on top and asks; going on goes back once more. A Back to another step, or to another view of the list of
 * employees, loses nothing and goes to the router as always.
 *
 * It runs in the capture phase and stops the event, so the router never sees a step that does not change the page.
 */
function useBackGuard(
  entry: { readonly current: Entry },
  loses: (url: URL) => Loses | null,
  leaving: { readonly current: boolean },
  question: (next: Pending) => void,
) {
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (leaving.current) return;
      const lost = loses(new URL(window.location.href));
      if (!lost) return;
      event.stopImmediatePropagation();
      window.history.pushState(entry.current.state, '', entry.current.href);
      question({ go: () => window.history.go(-1), loses: lost });
    };
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, [entry, loses, leaving, question]);
}
