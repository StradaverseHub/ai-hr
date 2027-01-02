'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { historyPlace, holdBack, returnToEntry, type HistoryPlace } from '@/lib/back-gate';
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
  /** What the parts answer when asked at once (see `useReportLeaveTypeUnsaved`). */
  const counts = useRef(new Map<string, () => number>());
  const holdsNow = useCallback(
    (key?: string) =>
      key === undefined ? now.current.hasUnsaved || [...counts.current.values()].some((count) => count() > 0) : (now.current.unsaved[key] ?? 0) > 0,
    [],
  );
  // Set once HR has answered, so nothing asks a second time on the way out.
  const leaving = useRef<Leaving>(false);
  const leavingFor = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Where the focus was when the question appeared: Stay gives it back. */
  const from = useRef<HTMLElement | null>(null);
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = pending !== null;
  }, [pending]);
  const question = useCallback((next: Pending) => {
    const at = document.activeElement;
    // Back pressed again while the question is open: the focus is in it, and there is one question, for the last thing asked. In another
    // question, which then waits below this one (Discard Changes), it is given back to that one.
    if (!isOpen.current) from.current = at instanceof HTMLElement ? at : null;
    setPending(next);
  }, []);

  const report = useCallback((key: string, changed: number) => {
    setUnsaved((prev) => ((prev[key] ?? 0) === changed ? prev : { ...prev, [key]: changed }));
  }, []);
  const countsNow = useCallback((key: string, count: () => number) => {
    counts.current.set(key, count);
    return () => void counts.current.delete(key);
  }, []);
  const ask = useCallback((go: () => void) => {
    if (!leaving.current && holdsNow()) question({ go, loses: 'all', stays: true });
    else go();
  }, [holdsNow, question]);
  const savesWith = useCallback((save: SaveLeaveType | null, steps: string) => setSaves({ save, steps }), []);

  const pathname = usePathname();
  const params = useSearchParams();
  const { entry, onScreen } = useLastEntry(pathname, params);
  /** What going to `url` would lose, or null when it loses nothing. */
  const loses = useCallback(
    (url: URL): Loses | null => {
      const from = leaveTypeStepOfAddress(new URL(entry.current.href));
      const to = leaveTypeStepOfAddress(url);
      // The cards are compared only for a way off this screen: this also runs for every link that is clicked on it.
      if (!from || !to || from.leaveTypeId !== to.leaveTypeId) return holdsNow() ? 'all' : null;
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
  const reporter = useMemo<LeaveTypeUnsavedReporter>(() => ({ report, countsNow, ask, askFor, savesWith, holds: holdsNow }), [report, countsNow, ask, askFor, savesWith, holdsNow]);

  // Both stand for as long as the screen is there and ask at that moment: what was typed just now may not have been drawn yet.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current || !holdsNow()) return;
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
  }, [holdsNow, loses, question, router]);

  const { keepBackHere, returnNow } = useBackGuard({ entry, onScreen, hasUnsaved, holdsNow, loses, leaving, question });
  /**
   * HR's answer counts for this one move: a page that is still here afterwards asks again. Not while the browser has the address of
   * another page already. That page can take its time, and this screen stays up until it is there.
   */
  const asksAgain = useCallback(() => {
    if (!leaving.current || !onScreen()) return;
    leaving.current = false;
    if (holdsNow()) keepBackHere();
  }, [onScreen, holdsNow, keepBackHere]);
  useEffect(() => {
    // HR turned back to this leave type instead, by one of its steps.
    if (leaving.current === 'gone') asksAgain();
  }, [pathname, params, asksAgain]);

  /** Goes on without what is unsaved. */
  const leave = (next: Pending) => {
    setPending(null);
    returnNow.current();
    if (!next.stays) {
      leaving.current = 'asked';
      clearTimeout(leavingFor.current);
      leavingFor.current = setTimeout(asksAgain, 1_000);
    }
    next.go();
  };
  const saveThenLeave = async (next: Pending) => {
    setPending(null);
    if (!(await saves.save?.())) return;
    if (now.current.draft && next.loses === 'all') setPending(next);
    else leave(next);
  };

  /**
   * What the question names. Discard Changes can be carried out while it is up (that waits for the page after a Save). Nothing is unsaved
   * then, and the question stays as it was asked until HR answers it.
   */
  const [named, setNamed] = useState({ cards, draft, steps: saves.steps });
  if (hasUnsaved && (named.cards !== cards || named.draft !== draft || named.steps !== saves.steps)) setNamed({ cards, draft, steps: saves.steps });
  /** The question, in the words of what would be lost. */
  const words = (next: Pending) => {
    if (next.loses === 'table') return { title: t('workspaceCloseTableTitle'), description: t('workspaceCloseTableDescription'), leave: t('workspaceCloseTableLeave') };
    if (next.loses === 'draft') return { title: t('workspaceDropDraftTitle'), description: t('workspaceDropDraftDescription'), leave: t('workspaceDropDraftLeave') };
    const leaveWords = t('workspaceLeaveUnsavedLeave');
    if (!named.cards) return { title: t('workspaceLeaveUnsavedTitle'), description: t('workspaceLeaveDraftDescription'), leave: leaveWords };
    if (!saves.save || !named.steps) return { title: t('workspaceLeaveUnsavedTitle'), description: t('workspaceLeaveUnsavedDescription'), leave: leaveWords };
    return {
      title: name ? t('workspaceSaveFirstTitle', { name }) : t('workspaceLeaveUnsavedTitle'),
      description: t(named.draft ? 'workspaceSaveFirstDescriptionDraft' : 'workspaceSaveFirstDescription', { steps: named.steps }),
      leave: leaveWords,
    };
  };
  const asks = pending && words(pending);
  const canSave = saves.save !== null && (pending?.loses === 'table' || (pending?.loses === 'all' && named.cards));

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
          onCancel={() => {
            returnNow.current();
            setPending((next) => (next === pending ? null : next));
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            from.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </LeaveTypeUnsavedContext.Provider>
  );
}

/** How long the browser may take to bring HR back to their entry. */
const RETURN_MS = 1_000;

/** HR has answered and leaves. `gone`: the browser has the other page's address, and this screen is still up until that page is there. */
type Leaving = false | 'asked' | 'gone';

type Entry = {
  href: string;
  state: unknown;
  /** The table open for editing on the Entitlement Table step, '' for none. */
  editing: string;
  place: HistoryPlace | null;
};

/** The history entry the browser is on. `before`: what is not in its address. */
function entryHere(before: Entry): Entry {
  const url = new URL(window.location.href);
  const at = leaveTypeStepOfAddress(url);
  return {
    href: url.href,
    state: window.history.state ?? before.state,
    // Another step's address does not name the table that is still open on its own.
    editing: at?.view === 'tables' ? (url.searchParams.get(EDIT_PARAM) ?? '') : before.editing,
    place: historyPlace(),
  };
}

/**
 * The history entry HR is on, as it was before a Back moved off it. The router changes the address without an event, so it is read
 * whenever the address was drawn anew; its own state is kept with it, which is how the router knows an entry as its own.
 */
function useLastEntry(pathname: string, params: { toString: () => string }) {
  const entry = useRef<Entry>({ href: 'http://in-app.invalid/', state: null, editing: '', place: null });
  const leaveType = useRef<string | null>(null);
  useEffect(() => {
    entry.current = entryHere(entry.current);
    leaveType.current = leaveTypeOf(`http://in-app.invalid${pathname}?${params.toString()}`) ?? leaveType.current;
  }, [pathname, params]);
  /** The browser has an address of the leave type on this screen. After a Back it has the other page's before that page is there. */
  const onScreen = useCallback(() => leaveType.current !== null && leaveTypeOf(window.location.href) === leaveType.current, []);
  return { entry, onScreen };
}

const leaveTypeOf = (href: string) => leaveTypeStepOfAddress(new URL(href))?.leaveTypeId ?? null;

/** Marks the spare entry where the browser does not tell what is below an entry. The router may drop it. */
const SPARE = '__aihrLeaveTypeSpare';
const isSpare = (state: unknown) => typeof state === 'object' && state !== null && SPARE in state;
/** The state of a spare entry: the router's own of the entry it stands for, by which the router knows it. */
const spareOf = (state: unknown): unknown => (historyPlace() ? state : { ...(state as object | null), [SPARE]: true });

/**
 * THE BROWSER'S BACK BUTTON. A page cannot refuse it: when `popstate` fires the address has already moved. So HR is brought back to
 * the entry they were on, and asked; going on makes the same way once more. A Back to another step, or to another view of the list of
 * employees, loses nothing and goes to the router as always. It is asked before the router and stops the event (lib/back-gate.ts), so
 * the router never hears of a Back that HR has not answered.
 *
 * THE SPARE ENTRY. Only a Back inside this document fires `popstate`. Where the leave type was opened by its own address (a bookmark, a
 * link from another site, a click on a page that was still loading), the page before is another document and Back would simply leave:
 * the browser may ask in its own words, and Safari on an iPhone asks nothing. So with something unsaved HR never stands on such an
 * entry: one more entry with the same address is put on top of it. Back then lands on the entry below, in this document and on the same
 * address, which is how it is known. It asks when something is unsaved, and goes on by itself when nothing is, so that HR leaves with
 * one press and never notices it. It also cuts off Forward to another document.
 *
 * HR COMES BACK TO THE SAME ENTRY, AND NOTHING IS PUSHED AFTER A BACK. Browsers pass over entries that a page added since HR last
 * touched it, so an entry added after a Back does not hold the next one. For the same reason, when HR goes Back to the first entry of
 * the document with something unsaved, the entry they came from becomes the spare.
 *
 * A RETURN THAT NEVER COMES. Firefox can drop it when Back is pressed again within a few hundredths of a second: it neither arrives nor
 * is refused, and the same return asked for again does nothing. HR would stand on the entry below, where the next Back leaves the
 * document. So when it has not come by the time HR answers, or after RETURN_MS, HR stands on a new entry, as when it is refused.
 *
 * Without the Navigation API (Safari before 26.2, Firefox before 147) the browser does not tell what is below an entry or how far it
 * moved. Then every first change puts the spare, entries are pushed, and Back from step to step asks one question too many.
 */
function useBackGuard({ entry, onScreen, hasUnsaved, holdsNow, loses, leaving, question }: {
  entry: RefObject<Entry>;
  onScreen: () => boolean;
  hasUnsaved: boolean;
  holdsNow: () => boolean;
  loses: (url: URL) => Loses | null;
  leaving: RefObject<Leaving>;
  question: (next: Pending) => void;
}): { keepBackHere: () => void; /** Ends a return that the browser has not made yet. */ returnNow: RefObject<() => void> } {
  const mounted = useRef(false);
  /** On the way back to an entry: its name, and the address and state it is to have. */
  const returning = useRef<{ key: string; as: Pick<Entry, 'href' | 'state'> } | null>(null);
  const returnNow = useRef(() => {});
  /** The address HR's answer leads to, as long as they are on the way. */
  const goal = useRef<string | null>(null);
  /** An entry was pushed since this document was opened, so nothing unknown is after it. */
  const pushed = useRef(false);

  /** With something unsaved: Back and Forward from where HR stands now must stay in this document. Never on another page's address. */
  const keepBackHere = useCallback(() => {
    if (!mounted.current || returning.current || leaving.current || !onScreen()) return;
    const place = historyPlace();
    const stays = place
      ? place.backStays && (place.forwardStays || pushed.current)
      : isSpare(entry.current.state) || window.history.length === 1;
    if (stays) return;
    window.history.pushState(spareOf(window.history.state), '', window.location.href);
    pushed.current = true;
    entry.current = entryHere(entry.current);
  }, [entry, onScreen, leaving]);

  useEffect(() => {
    if (hasUnsaved) keepBackHere();
  }, [hasUnsaved, keepBackHere]);

  useEffect(() => {
    mounted.current = true;
    /** HR stands on the entry `key` again, which then has this address. Where that is not possible, on a new one. */
    const standOn = (key: string | null | undefined, as: Pick<Entry, 'href' | 'state'>) => {
      const push = () => {
        returning.current = null;
        window.history.pushState(as.state, '', as.href);
        entry.current = entryHere(entry.current);
      };
      if (!key) return push();
      const way = { key, as };
      returning.current = way;
      // Also when HR was about to leave for another document meanwhile, and stayed.
      const instead = () => {
        if (returning.current === way && mounted.current) push();
      };
      returnNow.current = instead;
      returnToEntry(key, instead);
      setTimeout(instead, RETURN_MS);
    };
    const askAndGo = (from: Entry, lost: Loses, to: { at: number | undefined; steps: number; href: string | null }) => {
      standOn(from.place?.key, from);
      question({
        loses: lost,
        go: () => {
          const here = historyPlace();
          const steps = here && to.at !== undefined ? to.at - here.at : to.steps;
          goal.current = here ? to.href : null;
          // 0 would load the page anew.
          if (steps) window.history.go(steps);
        },
      });
    };
    const onPopState = (event: PopStateEvent) => {
      const way = returning.current;
      if (way) {
        event.stopImmediatePropagation();
        if (historyPlace()?.key !== way.key) return standOn(way.key, way.as);
        returning.current = null;
        // Another address when it takes over the one HR went to, or when the router wrote its own meanwhile.
        if (window.location.href !== way.as.href) window.history.replaceState(way.as.state, '', way.as.href);
        entry.current = entryHere(entry.current);
        if (holdsNow()) keepBackHere();
        return;
      }
      const from = entry.current;
      const to = entryHere(from);
      /** HR is where they wanted to be, and the router draws it. What is still unsaved on this screen is guarded there. */
      const arrived = () => {
        entry.current = to;
        if (holdsNow() && !to.place?.backStays && !isSpare(to.state)) standOn(to.place?.next, { href: to.href, state: spareOf(to.state) });
      };
      if (leaving.current) {
        const expected = goal.current;
        goal.current = null;
        if (expected !== null && to.href !== expected) {
          // The router wrote the leave type's address on that entry while HR was brought back from it.
          event.stopImmediatePropagation();
          window.history.replaceState(to.state, '', expected);
          window.location.reload();
        } else if (onScreen()) {
          leaving.current = false;
          arrived();
        } else leaving.current = 'gone';
        return;
      }
      const back = !from.place || !to.place || to.place.at < from.place.at;
      if (to.href === from.href && (to.place ? back || to.place.next !== null : holdsNow() || isSpare(from.state))) {
        // Between the spare and the entry it stands for.
        event.stopImmediatePropagation();
        if (back && holdsNow() && !(to.place?.at && to.place.backStays)) {
          if (to.place?.backStays) entry.current = to;
          else askAndGo(from, 'all', { at: to.place ? to.place.at - 1 : undefined, steps: -2, href: null });
          return;
        }
        // Nothing would be lost, or the entry below is of this document too and its own event asks.
        if (!holdsNow()) entry.current = to;
        window.history.go(back ? -1 : 1);
        return;
      }
      const lost = loses(new URL(to.href));
      if (lost) {
        event.stopImmediatePropagation();
        askAndGo(from, lost, { at: to.place?.at, steps: -1, href: to.href });
        return;
      }
      arrived();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // Out of the browser's own cache, as HR left it: what comes after this entry is not known any more.
      pushed.current = false;
      goal.current = null;
      // Left while it still waited for the page of this address, which the router now draws.
      if (!onScreen()) return;
      leaving.current = false;
      entry.current = entryHere(entry.current);
      if (holdsNow()) keepBackHere();
    };
    const letGo = holdBack(onPopState);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      mounted.current = false;
      returning.current = null;
      letGo();
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [entry, onScreen, holdsNow, keepBackHere, loses, leaving, question]);

  return { keepBackHere, returnNow };
}
