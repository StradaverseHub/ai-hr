'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';

/** Payloads this browser tab has already drawn once. */
const drawnBefore = new WeakSet<object>();

/**
 * a32e894e revision 4 — A PAGE THE BACK BUTTON BRINGS BACK SHOWS WHAT IS STORED NOW.
 *
 * The browser's Back and Forward restore a page from the router's memory, as it was when it was left. A leave type made
 * inactive on its own screen would still read "Active" on the list behind it, and the other way round. `payload` is an
 * object the server sent with the page: the same object arriving a second time means the page came out of that memory, so it
 * is drawn again, below the frame and without moving the scroll. A page opened by a link brings a new one and asks for nothing.
 */
export function useFreshAfterReturn(payload: object): void {
  const router = useRouter();
  // The payload this mounted copy already answered for: React may run an effect twice without a second visit.
  const answered = useRef<object | null>(null);
  useEffect(() => {
    if (answered.current === payload) return;
    answered.current = payload;
    if (drawnBefore.has(payload)) redrawPageKeepingFrame(router);
    drawnBefore.add(payload);
  }, [payload, router]);
}
