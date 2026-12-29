'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Button } from '@/components/ui';
import { AnchoredPanel, useAnchoredPanel } from '@/components/ui/anchored-panel';
import { cn } from '@/lib/utils';

/**
 * 86f2a191 — MORE, on a row of the workflow list: a menu button. The panel is drawn at the end of the document, beside its button
 * wherever that is, so the table around the row neither cuts it off nor moves it, and it follows the button when the page scrolls. Up,
 * Down, Home and End move between the items, Escape and Tab close it, and the focus goes back to the button. An item that cannot be used now stays, greyed, with its reason.
 */
export type RowMenuItem = { key: string; label: string; off?: string | null; danger?: boolean } & ({ href: string } | { onSelect: () => void });

const WIDTH = 224;
const itemCls = 'flex min-h-11 w-full flex-col items-start justify-center rounded-md px-3 py-1.5 text-left text-sm no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** For a button in a table: while it works, the spinner stands where the words were, so the button and its column keep their width. */
export const steadyInRowCls = 'relative [&>.action-spinner]:absolute [&>.action-spinner]:inset-0 [&>.action-spinner]:m-auto!';
export const inRowWords = (busy: boolean, words: string) => <span className={busy ? 'invisible' : undefined}>{words}</span>;

export function RowMenu({ label, name, items, busy = false, id }: { label: string; name: string; items: RowMenuItem[]; busy?: boolean; id: string }) {
  const [open, setOpen] = useState(false);
  const menu = useId();
  const button = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); button.current?.focus(); };
  const { at, anchorTo } = useAnchoredPanel({ open, onClose: () => close(), width: WIDTH, flipHeight: items.length * 48 + 16 });
  const placed = at !== null;

  useEffect(() => {
    if (!open || !placed) return;
    document.getElementById(menu)?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open, placed, menu]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!button.current?.contains(target) && !document.getElementById(menu)?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open, menu]);

  const onKeyDown = (e: KeyboardEvent) => {
    // From the button, so that Tab goes on to what follows it.
    if (e.key === 'Tab') { close(); return; }
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')], here = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? (here + 1) % all.length : e.key === 'ArrowUp' ? (here - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    all[to]?.focus();
  };
  return (
    <>
      <Button ref={button} type="button" id={id} variant="outline" className={cn('px-3', steadyInRowCls)} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menu : undefined}
        aria-label={`${label}: ${name}`} aria-busy={busy || undefined} disabled={busy}
        onClick={() => { if (open) { close(); return; } if (button.current) anchorTo(button.current); setOpen(true); }}>
        {inRowWords(busy, label)}
      </Button>
      {open && createPortal(
        <AnchoredPanel at={at} id={menu} role="menu" className="w-56 p-1" aria-label={`${label}: ${name}`} onKeyDown={onKeyDown}>
          {items.map((item) => {
            const text = <><span>{item.label}</span>{item.off && <span className="text-xs font-normal">{item.off}</span>}</>;
            const cls = cn(itemCls, item.off ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer hover:bg-muted', item.danger && !item.off && 'text-destructive');
            return 'href' in item
              ? <Link key={item.key} role="menuitem" tabIndex={-1} href={item.href} className={cls}>{text}</Link>
              : <button key={item.key} type="button" role="menuitem" tabIndex={-1} aria-disabled={item.off ? true : undefined} className={cls}
                  onClick={() => { if (item.off) return; close(); item.onSelect(); }}>{text}</button>;
          })}
        </AnchoredPanel>,
        document.body,
      )}
    </>
  );
}
