'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * 52307561 — a part of a page that keeps its size and scrolls inside it, for a reader who has to SEE that there is more.
 *
 *  · `.report-scroll` (app/globals.css) draws its bar wide and dark for as long as there is more to read, in this box only.
 *  · A phone, and a Mac set that way, lays a thin bar over the content and fades it out. There the box draws one of its own on
 *    the same edge. It takes no room and no touches, so nothing moves or stops working when it appears.
 *  · While there is more, the box is a named region that Tab reaches and the arrow keys scroll, with the focus outline every
 *    other stop has. While everything is in sight it is no stop at all.
 *
 * The bars are placed by the box's own offsets, so its parent has to be positioned (`relative`). They come before the box: it
 * stays the last child of its parent.
 */
export function ScrollRegion({ label, className, testId, children }: { label: string; className?: string; testId?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), down = useRef<HTMLSpanElement>(null), across = useRef<HTMLSpanElement>(null);
  const [more, setMore] = useState(false);
  // After every drawing: what is inside is what changes most.
  useEffect(() => {
    const el = box.current!, bars = { down: down.current!, across: across.current! };
    const place = () => {
      const part = (bar: HTMLElement, axis: 'Y' | 'X', seen: number, all: number, at: number) => {
        if (bar.hidden) return;
        const size = Math.max(24, (seen * seen) / all), handle = bar.firstElementChild as HTMLElement;
        handle.style[axis === 'Y' ? 'height' : 'width'] = `${size}px`;
        handle.style.transform = `translate${axis}(${(seen - size) * Math.min(1, Math.max(0, at / (all - seen)))}px)`;
      };
      part(bars.down, 'Y', el.clientHeight, el.scrollHeight, el.scrollTop);
      part(bars.across, 'X', el.clientWidth, el.scrollWidth, el.scrollLeft);
    };
    const measure = () => {
      const [tall, wide] = [el.scrollHeight > el.clientHeight + 1, el.scrollWidth > el.clientWidth + 1];
      setMore(tall || wide);
      // A bar that the device gives room takes it from the inside of the box.
      bars.down.hidden = !tall || el.offsetWidth > el.clientWidth;
      bars.across.hidden = !wide || el.offsetHeight > el.clientHeight;
      Object.assign(bars.down.style, { top: `${el.offsetTop}px`, left: `${el.offsetLeft + el.offsetWidth - 7}px`, height: `${el.clientHeight}px` });
      Object.assign(bars.across.style, { top: `${el.offsetTop + el.offsetHeight - 7}px`, left: `${el.offsetLeft}px`, width: `${el.clientWidth}px` });
      place();
    };
    measure();
    el.addEventListener('scroll', place, { passive: true });
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resized?.observe(el);
    for (const child of el.children) resized?.observe(child);
    return () => { resized?.disconnect(); el.removeEventListener('scroll', place); };
  });
  const track = 'pointer-events-none absolute z-10 rounded-full bg-[color-mix(in_srgb,var(--muted-foreground)_22%,var(--popover))]';
  return (
    <>
      <span ref={down} hidden aria-hidden="true" data-scroll-bar="down" className={cn(track, 'w-1.5')}><span className="block w-full rounded-full bg-muted-foreground" /></span>
      <span ref={across} hidden aria-hidden="true" data-scroll-bar="across" className={cn(track, 'h-1.5')}><span className="block h-full rounded-full bg-muted-foreground" /></span>
      {/* No room is kept for a bar that is not there: what fits is drawn as wide as the rest of the card. */}
      <div ref={box} data-testid={testId} className={cn('report-scroll [scrollbar-gutter:auto]!', className)} {...(more ? { role: 'region', tabIndex: 0, 'aria-label': label } : {})}>
        {children}
      </div>
    </>
  );
}
