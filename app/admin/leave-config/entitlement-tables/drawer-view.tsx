'use client';

/**
 * 45febbb2 — A VIEW IN THE PLACE OF A DRAWER'S FORM: what a save would change, employees in two tables, the review before a table is
 * created. No drawer stands on top of a drawer. The form stays mounted behind it with everything HR typed, out of sight, and going back
 * finds it where it was: at the same place of the page, with the focus on the button that led away.
 */
import { useCallback, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { cn } from '@/lib/utils';

const VIEW_ATTR = 'data-drawer-view';
/** For the drawer's `className`: the scroll bar has its place kept, so what stands beside it does not get narrower when rows arrive. */
export const STEADY_BODY = '[&_[data-drawer-body]]:[scrollbar-gutter:stable]';

/** `view`: what is shown instead of the form, null for the form itself. `backTo`: takes the focus when HR comes back, where the button
 *  that led away had lost it already. */
export function useDrawerView(view: string | null, backTo?: RefObject<HTMLElement | null>) {
  const box = useRef<HTMLDivElement>(null);
  const before = useRef<{ top: number; focus: Element | null }>({ top: 0, focus: null });
  const was = useRef(view);
  const scrolls = () => box.current?.closest('[data-drawer-body]') ?? null;
  /** Before a view takes the form's place. */
  const leaveForm = useCallback(() => {
    before.current = { top: scrolls()?.scrollTop ?? 0, focus: document.activeElement };
  }, []);
  useLayoutEffect(() => {
    if (was.current === view) return;
    was.current = view;
    const body = scrolls();
    if (view !== null) {
      if (body) body.scrollTop = 0;
      box.current?.querySelector<HTMLElement>(`[${VIEW_ATTR}]`)?.focus({ preventScroll: true });
      return;
    }
    const { top, focus } = before.current;
    if (body) body.scrollTop = top;
    const target = backTo?.current ?? focus;
    if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
  }, [view, backTo]);
  return { box, leaveForm };
}

export function DrawerView({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div {...{ [VIEW_ATTR]: '' }} tabIndex={-1} className={cn('outline-none', className)}>
      {children}
    </div>
  );
}
