'use client';
import { useEffect, useRef, type RefObject } from 'react';

/** 46df174c — an open pop-up that stands beside its button closes on a press outside `root` and on Escape. A list opened inside it closes
 *  first: that field marks the key as used. */
export function useDismiss(open: boolean, root: RefObject<HTMLElement | null>, onClose: () => void): void {
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const pressed = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) latest.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) latest.current(); };
    document.addEventListener('mousedown', pressed);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', pressed);
      document.removeEventListener('keydown', key);
    };
  }, [open, root]);
}
