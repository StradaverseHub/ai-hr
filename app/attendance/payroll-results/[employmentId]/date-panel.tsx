'use client';

import {useState, type ReactNode} from 'react';
import {Drawer} from '@/components/ui/drawer';

/** One date of the table: its contents open in the side panel, so nothing in the page behind it moves. The contents came with
 * the page; opening reads nothing. */
export function AttendancePayDatePanel({label, title, closeLabel, children}: {label: string; title: string; closeLabel: string; children: ReactNode}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="whitespace-nowrap rounded-sm font-medium text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{label}</button>
      <Drawer open={open} onOpenChange={setOpen} title={title} closeLabel={closeLabel} width="wide">{children}</Drawer>
    </>
  );
}
