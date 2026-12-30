'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { leaveCheck, reminderWords, type LeaveMemory, type LeaveReady } from '@/packs/performance/onehr/journey-reminder-model';
import { Bubble } from './journey-chat';
import { MOVE_ATTRIBUTE } from './journey-move';

type Going = { href: string; to: string | null; mark: string };
const keyOf = (id: string) => `journey-leave:${id}`;
/** Kept for this browser tab only: a mark of the card and a date, never an answer. A browser that keeps nothing only
 * means the reminder may show again. */
function recall(id: string): LeaveMemory {
  try { return JSON.parse(sessionStorage.getItem(keyOf(id)) ?? '{}') as LeaveMemory; } catch { return {}; }
}
function keep(id: string, memory: LeaveMemory) {
  try { sessionStorage.setItem(keyOf(id), JSON.stringify(memory)); } catch { /* nothing kept */ }
}

/** Stops a move to another part once, while the part on screen is filled in and not submitted. */
export function useLeaveReminder(ready: LeaveReady | null) {
  const router = useRouter();
  const [going, setGoing] = useState<Going | null>(null);
  // A reminder is about the card as it was: once that changes, or is submitted, it is gone.
  const up = going && ready?.mark === going.mark ? going : null;
  /** True when the move waits for them to choose. */
  const held = (href: string, to: string | null) => {
    if (!ready) return false;
    const { hold, memory } = leaveCheck(ready, !!up, recall(ready.id), todayInKualaLumpur());
    keep(ready.id, memory);
    setGoing(hold ? { href, to, mark: ready.mark } : null);
    return hold;
  };
  const latest = useRef(held);
  useEffect(() => { latest.current = held; });
  // The tabs and the Mine / Team switch sit above the frame, so their clicks are caught on the page. One that opens a
  // new tab or window leaves nothing, and passes.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>(`a[${MOVE_ATTRIBUTE}]`) : null;
      if (!link || !latest.current(link.getAttribute('href') ?? '', link.getAttribute(MOVE_ATTRIBUTE) || null)) return;
      e.preventDefault(); e.stopPropagation();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  return {
    up,
    move: (href: string, to: string) => { if (!held(href, to)) router.push(href); },
    later: () => { if (up && !held(up.href, up.to)) router.push(up.href); },
  };
}

/** The agent's line and the small card under it. */
export function JourneyReminder({ ready, to, onLater, onSubmit }: { ready: LeaveReady; to: string | null; onLater: () => void; onSubmit: () => void }) {
  const box = useRef<HTMLDivElement>(null), words = reminderWords(ready, to);
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); box.current?.focus({ preventScroll: true }); }, []);
  return <div ref={box} tabIndex={-1} className="flex flex-col gap-2 outline-none">
    <Bubble line={{ id: 'leave', who: 'agent', say: words.say, chips: [] }} />
    <section aria-label={words.head} className="ml-[34px] rounded-lg md:max-w-[80%] border border-border bg-card p-3">
      <h3 className="text-sm font-semibold">{words.head}</h3>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onLater} className="min-h-9 rounded-md border border-border bg-card px-3 text-sm font-medium hover:bg-muted">{words.later}</button>
        <button type="button" onClick={onSubmit} className="min-h-9 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90">{words.act}</button>
      </div>
    </section>
  </div>;
}
