'use client';

import { useEffect, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * Board 7c0525d3 (plan revision 2) — ONE hover controller for the rail's module fly-outs, shared by the Classic and
 * Atelier layouts (components/sidebar.tsx). Monolith lists a module's pages inline and does not use it.
 *
 * WHAT A MOUSE DOES (640px and wider, `pointerType === 'mouse'` only):
 *  - Resting on a module trigger for NAV_HOVER_OPEN_MS opens its panel. A shorter pass does nothing, so sweeping over
 *    other modules on the way to an open panel never switches it; resting on another module for the full delay does.
 *  - A mouse click opens the panel and never toggles it closed.
 *  - The hover region is the rail plus the open panel. While the pointer is in either, nothing closes; the gap
 *    between them is crossed well inside the close delay. NAV_HOVER_CLOSE_MS after the pointer leaves the region a
 *    mouse-opened panel closes, whether hover or a mouse click opened it.
 *  - A mouse-opened panel renders no backdrop and does not take focus. The first click outside therefore reaches
 *    its target: an outside `pointerdown` (capture phase, never preventDefault) closes the panel at once.
 *  - A collapsed rail PEEKS: it widens over the page while the pointer is in the region and narrows again when it
 *    leaves. The rail keeps its collapsed footprint, so the page does not move, and the remembered Collapse /
 *    Expand setting (the `rail_collapsed` cookie) is never read or written here.
 *
 * WHAT DOES NOT CHANGE: a keyboard activation (a click whose `detail` is 0), touch and pen, and every screen below
 * 640px keep today's toggle, backdrop and focus on the first page. Picking a page, Escape and an outside click still
 * close at once. Nothing here decides which pages a person sees: the sidebar renders the same permission-filtered
 * rows, and this only decides when an already-rendered panel is shown.
 */

export const NAV_HOVER_OPEN_MS = 200;
export const NAV_HOVER_CLOSE_MS = 500;
/** How long a peeking rail stays an overlay while it narrows back (the rails' width transitions are 150-200ms), so
 *  the page beside it never reflows. */
export const NAV_PEEK_SETTLE_MS = 250;
/** Asked as a max-width, like components/ui/anchored-panel.tsx: an environment that cannot answer (jsdom, no
 *  matchMedia) gets the desktop behaviour its tests are written against; a phone is reached only by a real viewport
 *  or a test that installs a matchMedia saying so. */
export const NAV_HOVER_NARROW_QUERY = '(max-width: 639.98px)';

/** How the open panel was opened: only `mouse` panels lose the backdrop and close on leaving the region. */
export type NavOpenVia = 'mouse' | 'keyboard' | 'touch';
/** `on`: the collapsed rail is widened over the page. `settling`: it is narrowing back, still as an overlay. */
export type NavPeek = 'off' | 'on' | 'settling';

type NavOpen = { key: string; via: NavOpenVia } | null;
type Timer = ReturnType<typeof setTimeout>;
type Point = { x: number; y: number };
type Live = { enabled: boolean; canPeek: boolean };

/** Spread onto a module trigger (the Classic NavFlyout button, the Atelier module button or chevron). */
export type NavTriggerHandlers = {
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onClick: (event: ReactMouseEvent<HTMLElement>) => void;
};
/** Spread onto the rail (the aside) and onto the open panel: together they are the hover region. */
export type NavHoverRegion = {
  ref: (element: HTMLElement | null) => void;
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
};

const isNarrow = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NAV_HOVER_NARROW_QUERY).matches;

/** Created once per sidebar. Every callback reads the controller's own variables only, so all of them are stable. */
function createNavHover(setOpenState: (next: NavOpen) => void, setPeekState: (next: NavPeek) => void, initial: Live) {
  const live: Live = { ...initial };
  let open: NavOpen = null;
  let peek: NavPeek = 'off';
  const timers: { open?: Timer; close?: Timer; peek?: Timer; settle?: Timer } = {};
  let openTimerKey: string | null = null;
  const elements: { rail: HTMLElement | null; panel: HTMLElement | null } = { rail: null, panel: null };
  const inside = { rail: false, panel: false };
  let lastPointerDown: string | null = null;
  let lastPoint: Point | null = null;
  /** Where the pointer stood when the collapsed rail widened. The rows move under a pointer that has not moved, and
   *  the browser may then report the row now under it as "entered"; that is not the person pointing at it. Until
   *  the pointer really moves, a module is not pointed at; its first real movement over a module is. */
  let peekAnchor: Point | null = null;

  const setOpen = (next: NavOpen) => {
    if (next === open || (next && open && next.key === open.key && next.via === open.via)) return;
    open = next;
    setOpenState(next);
  };
  const setPeek = (next: NavPeek) => {
    if (next === peek) return;
    peek = next;
    setPeekState(next);
  };
  const clear = (name: keyof typeof timers) => {
    const timer = timers[name];
    if (timer !== undefined) clearTimeout(timer);
    timers[name] = undefined;
    if (name === 'open') openTimerKey = null;
  };
  const note = (event: ReactPointerEvent<HTMLElement>) => { lastPoint = { x: event.clientX, y: event.clientY }; };
  const atPeekAnchor = (event: ReactPointerEvent<HTMLElement>) =>
    !!peekAnchor && event.clientX === peekAnchor.x && event.clientY === peekAnchor.y;
  const pointing = (event: ReactPointerEvent<HTMLElement>) => event.pointerType === 'mouse' && live.enabled && !isNarrow();
  const contains = (element: HTMLElement | null, node: unknown) => !!element && node instanceof Node && element.contains(node);

  /** Narrow back. The overlay stays for the settle window so the rail never pushes the page while it shrinks. */
  const endPeek = () => {
    clear('peek');
    peekAnchor = null;
    if (peek !== 'on') return;
    setPeek('settling');
    clear('settle');
    timers.settle = setTimeout(() => {
      timers.settle = undefined;
      if (peek === 'settling') setPeek('off');
    }, NAV_PEEK_SETTLE_MS);
  };
  /** At once, with no settle: the remembered setting itself is changing. */
  const stopPeek = () => {
    clear('peek');
    clear('settle');
    peekAnchor = null;
    setPeek('off');
  };
  /** The pointer has been outside the region for the close delay: close a mouse panel, end the peek. */
  const scheduleClose = () => {
    clear('close');
    timers.close = setTimeout(() => {
      timers.close = undefined;
      if (open?.via === 'mouse') setOpen(null);
      endPeek();
    }, NAV_HOVER_CLOSE_MS);
  };

  const regionEnter = (which: 'rail' | 'panel') => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse' || !live.enabled) return;
    inside[which] = true;
    note(event);
    clear('close');
    if (which === 'rail' && live.canPeek && peek !== 'on' && timers.peek === undefined && !isNarrow()) {
      timers.peek = setTimeout(() => {
        timers.peek = undefined;
        if (!live.enabled || !live.canPeek || isNarrow()) return;
        clear('settle');
        // The rows move as the rail widens: what was under the pointer is no longer what it points at.
        clear('open');
        peekAnchor = lastPoint;
        setPeek('on');
      }, NAV_HOVER_OPEN_MS);
    }
  };
  const regionLeave = (which: 'rail' | 'panel') => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse' || !live.enabled) return;
    inside[which] = false;
    // A pass over the rail shorter than the delay does not widen it.
    if (which === 'rail') clear('peek');
    // Straight from the rail into the panel, or back: still inside the region.
    if (contains(which === 'rail' ? elements.panel : elements.rail, event.relatedTarget)) return;
    scheduleClose();
  };
  const regionMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse') return;
    note(event);
    if (!atPeekAnchor(event)) peekAnchor = null;
  };

  const rail: NavHoverRegion = {
    ref: (element) => { elements.rail = element; if (!element) inside.rail = false; },
    onPointerEnter: regionEnter('rail'),
    onPointerLeave: regionLeave('rail'),
    onPointerMove: regionMove,
  };
  const panel: NavHoverRegion = {
    ref: (element) => {
      elements.panel = element;
      // A panel that closes under the pointer (Escape, a keyboard switch) leaves it outside the region with no
      // pointerleave to say so.
      if (!element && inside.panel) {
        inside.panel = false;
        if (!inside.rail && live.enabled) scheduleClose();
      }
    },
    onPointerEnter: regionEnter('panel'),
    onPointerLeave: regionLeave('panel'),
    onPointerMove: regionMove,
  };

  /** Rest on a module for the open delay. Another module's pending open is dropped: a pass does not switch. */
  const pointAt = (key: string, event: ReactPointerEvent<HTMLElement>) => {
    note(event);
    peekAnchor = null;
    clear('open');
    if (open?.key === key) return;
    openTimerKey = key;
    timers.open = setTimeout(() => {
      timers.open = undefined;
      openTimerKey = null;
      if (open?.key !== key) setOpen({ key, via: 'mouse' });
    }, NAV_HOVER_OPEN_MS);
  };

  const trigger = (key: string): NavTriggerHandlers => ({
    onPointerEnter: (event) => { if (pointing(event) && !atPeekAnchor(event)) pointAt(key, event); },
    // Only right after a peek: the module the rows slid under the pointer counts once the pointer moves on it.
    onPointerMove: (event) => { if (peekAnchor && pointing(event) && !atPeekAnchor(event)) pointAt(key, event); },
    onPointerLeave: () => { if (openTimerKey === key) clear('open'); },
    onPointerDown: (event) => { lastPointerDown = event.pointerType; },
    onClick: (event) => {
      const pointer = lastPointerDown;
      lastPointerDown = null;
      clear('open');
      // A keyboard activation (Enter / Space) is a click with detail 0. Touch, pen and phones keep today's toggle.
      const via: NavOpenVia = event.detail === 0 ? 'keyboard'
        : pointer === 'mouse' && live.enabled && !isNarrow() ? 'mouse' : 'touch';
      if (via === 'mouse') {
        clear('close');
        setOpen({ key, via });
        return;
      }
      setOpen(open?.key === key ? null : { key, via });
    },
  });

  const outsidePointerDown = (event: PointerEvent) => {
    if (contains(elements.rail, event.target) || contains(elements.panel, event.target)) return;
    clear('open');
    clear('close');
    if (open?.via === 'mouse') setOpen(null);
    endPeek();
  };

  return {
    rail,
    panel,
    trigger,
    outsidePointerDown,
    stopPeek,
    /** The sidebar's current enabled / canPeek; a peek the rail can no longer show ends. */
    configure: (next: Live) => {
      live.enabled = next.enabled;
      live.canPeek = next.canPeek;
      if (!next.enabled || !next.canPeek) stopPeek();
    },
    /** Escape returns focus to the module only when focus is in the menu: a mouse-opened panel never took it, and
     *  a person typing elsewhere on the page keeps their place. */
    focusInMenu: () => {
      const active = typeof document === 'undefined' ? null : document.activeElement;
      return contains(elements.rail, active) || contains(elements.panel, active);
    },
    /** Picking a page, or the backdrop of a keyboard / touch panel: close at once, and end a peek. */
    close: () => { clear('open'); clear('close'); setOpen(null); endPeek(); },
    /** Escape, switching workspace, the phone menu button: close the panel; the pointer may still be on the rail. */
    closePanel: () => { clear('open'); setOpen(null); },
    /** A route change: nothing pending may fire on the new page. */
    reset: () => { clear('open'); clear('close'); setOpen(null); endPeek(); },
    dispose: () => { clear('open'); clear('close'); clear('peek'); clear('settle'); },
  };
}

/**
 * The controller's state for the sidebar. `enabled` is false in Monolith; `canPeek` is the remembered collapsed
 * setting as it applies here (never in Monolith or in Classic's phone drawer).
 */
export function useNavHover({ enabled, canPeek }: { enabled: boolean; canPeek: boolean }) {
  const [open, setOpen] = useState<NavOpen>(null);
  const [peek, setPeek] = useState<NavPeek>('off');
  const [controller] = useState(() => createNavHover(setOpen, setPeek, { enabled, canPeek }));
  useEffect(() => { controller.configure({ enabled, canPeek }); }, [controller, enabled, canPeek]);
  // Unmount: nothing pending may fire after the rail is gone.
  useEffect(() => controller.dispose, [controller]);

  const mouseOpened = enabled && open?.via === 'mouse';
  const peekState: NavPeek = enabled && canPeek ? peek : 'off';
  const listening = mouseOpened || peekState === 'on';
  useEffect(() => {
    if (!listening) return;
    // Capture, and never preventDefault: the panel closes and the click still lands where it was aimed.
    document.addEventListener('pointerdown', controller.outsidePointerDown, true);
    return () => document.removeEventListener('pointerdown', controller.outsidePointerDown, true);
  }, [controller, listening]);

  return {
    openKey: enabled ? open?.key ?? null : null,
    /** No backdrop and no focus move: the panel came from a mouse. */
    mouseOpened,
    peek: peekState,
    trigger: controller.trigger,
    rail: controller.rail,
    panel: controller.panel,
    close: controller.close,
    closePanel: controller.closePanel,
    reset: controller.reset,
    stopPeek: controller.stopPeek,
    focusInMenu: controller.focusInMenu,
  };
}
